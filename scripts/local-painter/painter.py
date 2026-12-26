"""The painter. It gets a view of the city with exact distances and gives back a painted picture. It works on this Mac, without a network and without cost.

A strength map says what may change: 0 keep this paint, 0.6 make this coarse paint finer, 1 paint something new.
Model: Z-Image-Turbo with ControlNet Union 2.1 (Apache-2.0), in the 4 bit version for Apple computers."""

import hashlib
import os
import time

os.environ.setdefault("HF_HUB_OFFLINE", "1")
import cv2
import mlx.core as mx
import numpy as np
from mflux.models.common.config.config import Config
from mflux.models.common.config.model_config import ModelConfig
from mflux.models.z_image.model.z_image_text_encoder.prompt_encoder import PromptEncoder
from mflux.models.z_image.variants.controlnet.z_image_turbo_controlnet import (
    ZImageTurboControlnet,
)


def nearness(dist, land):
    """The hint of distances: white is near, black is far or sky. dist: 1 / metres."""
    d = np.where(land > 0.5, dist, 0.0)
    top = np.percentile(d[land > 0.5], 99.8)
    d = np.clip(d / top, 0, 1)
    return np.repeat((d * 255).astype(np.uint8)[..., None], 3, 2)


def lines(picture, low=100, high=200):
    """The hint of lines: beams, windows, doors, stones."""
    e = cv2.Canny(cv2.cvtColor(picture, cv2.COLOR_RGB2GRAY), low, high)
    return np.repeat(e[..., None], 3, 2)


class Painter:
    def __init__(self, model, notes):
        t = time.time()
        self.m = ZImageTurboControlnet(model_path=model)
        self.notes = notes
        os.makedirs(notes, exist_ok=True)
        self.ready = time.time() - t

    def words(
        self, text
    ):  # the text model is needed once for each description, then its numbers lie on the disk
        f = f"{self.notes}/{hashlib.sha256(text.encode()).hexdigest()[:16]}.safetensors"
        if not os.path.exists(f):
            v = PromptEncoder.encode_prompt(
                text, self.m.tokenizers["z_image"], self.m.text_encoder
            ).astype(mx.float32)
            mx.eval(v)
            mx.save_safetensors(f, {"v": v})
        return mx.load(f)["v"].astype(ModelConfig.precision)

    def quiet(self):  # frees the memory of the text model
        self.m.text_encoder = None
        mx.clear_cache()

    def code(self, picture):  # H x W x 3 in -1..1 to 16 x 1 x H/8 x W/8
        return self.m.vae.encode(
            mx.array(picture.transpose(2, 0, 1)[None].astype(np.float32)).astype(
                ModelConfig.precision
            )
        )[0]

    def paint(self, picture, change, hints, words, steps=8, seed=7, tell=None):
        """picture: H x W x 3 bytes. change: H x W from 0 to 1. hints: list of (picture, weight)."""
        h, w = picture.shape[:2]
        m = self.m
        c = Config(
            model_config=m.model_config,
            width=w,
            height=h,
            num_inference_steps=steps,
            guidance=0.0,
        )
        sig = c.scheduler.sigmas
        start = self.code(picture / 127.5 - 1)
        small = cv2.resize(
            change.astype(np.float32), (w // 8, h // 8), interpolation=cv2.INTER_AREA
        )
        may = mx.array(small)[None, None]
        noise = mx.random.normal(start.shape, key=mx.random.key(seed)).astype(
            start.dtype
        )
        keep = (cv2.dilate(change.astype(np.float32), np.ones((9, 9))) <= 0).astype(
            np.float32
        )
        known = cv2.resize(keep, (w // 8, h // 8), interpolation=cv2.INTER_NEAREST)
        extra = (
            mx.concatenate(
                [
                    mx.array(known)[None, None].astype(start.dtype),
                    self.code((picture / 127.5 - 1) * keep[..., None]),
                ]
            )
            if keep.any()
            else mx.zeros((17, *start.shape[1:]), dtype=start.dtype)
        )
        rules = [
            (mx.concatenate([self.code(p / 127.5 - 1), extra]), k) for p, k in hints
        ]
        x = noise
        for t in range(steps):
            s = sig[t].item()
            x = (
                mx.where(may < s - 1e-4, (1 - s) * start + s * noise, x)
                if t == 0 or (small < s).any()
                else x
            )
            add = {}
            for rule, k in rules:
                for i, v in m.controlnet(
                    x=x,
                    t=t,
                    sigmas=sig,
                    cap_feats=words,
                    control_context=rule,
                    conditioning_scale=k,
                ).items():
                    add[i] = add[i] + v if i in add else v
            x = c.scheduler.step(
                noise=m.transformer(
                    timestep=t,
                    x=x,
                    cap_feats=words,
                    sigmas=sig,
                    controlnet_block_samples=add,
                ),
                timestep=t,
                latents=x,
            )
            mx.eval(x)
            if tell:
                tell(t + 1, steps)
        out = m.vae.decode(x[None])[0, :, 0]
        out = (
            np.array(mx.clip(out * 0.5 + 0.5, 0, 1).astype(mx.float32)).transpose(
                1, 2, 0
            )
            * 255
        )
        mx.clear_cache()
        soft = (
            cv2.GaussianBlur(
                (cv2.dilate(change.astype(np.float32), np.ones((5, 5))) > 0).astype(
                    np.float32
                ),
                (0, 0),
                3,
            )[..., None]
            if keep.any()
            else 1.0
        )
        return np.clip(picture * (1 - soft) + out * soft, 0, 255).astype(np.uint8)
