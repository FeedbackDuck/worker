import { useCallback, useState } from "react";
import { errorText } from "@/domain/errors";
import { useI18n } from "@/i18n/provider";

/** Runs one action at a time and shows its localized error. */
export function useAction() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (action: () => Promise<unknown>): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        await action();
        return true;
      } catch (caught) {
        setError(errorText(caught, t));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

  return { busy, error, run, setError };
}
