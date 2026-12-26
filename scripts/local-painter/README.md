# Paint a wall on an Apple Silicon Mac

Use a local web server with the optional painter. Keep both services on loopback.
The worker reads one camera view, a geometry guide and a mask. It makes no cloud image request.
The initial model download needs about 8.2 GB. Keep the weights outside the repository.

## Prepare the worker

Run these commands from the repository root. Check the model card and the license before you download the weights.

```sh
export LOCAL_PAINTER_HOME="$HOME/.local/share/openflipbook-painter"
uv venv --python 3.12 "$LOCAL_PAINTER_HOME/.venv"
bin="$LOCAL_PAINTER_HOME/.venv/bin"
uv pip install --python "$bin/python" mflux==0.25.0 opencv-python-headless pillow
"$bin/hf" download mflux-community/z-image-turbo-controlnet-union-2-1-mflux-q4 \
  --revision f7a4ab9f5f96bf48ce5c3b9fc2ff626656bcd91b \
  --local-dir "$LOCAL_PAINTER_HOME/model"
```

## Start the services

Set the same private token for the web server and the worker. Use a new token each time.
If you use a job scheduler, set PAINTER_RUNNER to its executable path before you start the worker.
The worker runs one render at a time. It stops a render if swap use increases by 4 GB.

```sh
export LOCAL_PAINTER_TOKEN="$(openssl rand -hex 32)"
(
  "$LOCAL_PAINTER_HOME/.venv/bin/python" scripts/local-painter/server.py &
  worker=$!
  trap 'kill "$worker" 2>/dev/null' EXIT
  cd apps/web && pnpm exec next dev -H 127.0.0.1
)
```

1. Open http://127.0.0.1:3000/walk/demo in a browser with WebGL 2.
2. Select a landmark. Select **Coat Paint Plate**.
3. Check the architecture. Discard the result if a door, window or roof changed.
4. To apply the paint, select **Keep this plate**. Toggle **Painted walls** to compare the views.
5. Press Ctrl-C to stop the services.

The demo keeps paint until you reload it. To save paint, use a world that you own with MongoDB configured.
A change to the geometry hides plates from older revisions. Only the local painter can issue a proof for a new plate.
The review step does not certify the identity of a building or a route.
