import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorText } from "@/domain/errors";
import { useI18n } from "@/i18n/provider";

type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  desc: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  typed?: string;
  onConfirm: () => Promise<unknown>;
};

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  desc,
  confirmLabel,
  destructive = false,
  typed,
  onConfirm,
}: ConfirmDialogProps) {
  const { t } = useI18n();
  const [typedValue, setTypedValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setTypedValue("");
    setError(null);
    setBusy(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (busy) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      reset();
      onOpenChange(false);
    } catch (caught) {
      setError(errorText(caught, t));
      setBusy(false);
    }
  };

  const blocked = typed !== undefined && typedValue !== typed;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="confirm-dialog">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription asChild>
              <div className="text-sm text-muted-foreground">{desc}</div>
            </DialogDescription>
          </DialogHeader>
          {typed !== undefined && (
            <div className="space-y-1.5">
              <Label htmlFor="confirm-typed-input">
                {t("appSettings.confirmType", { id: typed })}
              </Label>
              <Input
                id="confirm-typed-input"
                value={typedValue}
                autoComplete="off"
                spellCheck={false}
                data-testid="confirm-typed"
                onChange={(event) => setTypedValue(event.target.value)}
              />
            </div>
          )}
          {error !== null && (
            <p role="alert" className="text-sm text-[var(--fd-bad)]">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              data-testid="confirm-cancel"
              onClick={() => handleOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant={destructive ? "destructive" : "default"}
              disabled={busy || blocked}
              data-testid="confirm-action"
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
