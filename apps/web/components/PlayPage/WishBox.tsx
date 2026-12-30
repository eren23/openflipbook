import type { ComponentProps } from "react";

/** One line for a question. A tall box shows all of a long description. Enter presses Go. */
export function WishBox({ tall, ...rest }: ComponentProps<"textarea"> & { tall: boolean }) {
  return (
    <textarea
      className={`max-h-[40vh] min-w-[8rem] flex-1 resize-none bg-transparent outline-none placeholder:opacity-60 ${tall ? "basis-full [field-sizing:content]" : "overflow-hidden"}`}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.form?.querySelector<HTMLButtonElement>("[type=submit]")?.click();
      }}
      {...rest}
    />
  );
}
