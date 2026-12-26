import type * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type PasswordInputProps = Omit<React.ComponentProps<"input">, "type">;

/** Always masked. Secrets never render as plain text in the DOM. */
export function PasswordInput({ className, ...props }: PasswordInputProps) {
  return (
    <Input
      {...props}
      type="password"
      autoCorrect="off"
      spellCheck={false}
      autoCapitalize="off"
      className={cn("h-9", className)}
    />
  );
}
