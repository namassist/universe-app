"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";

/**
 * A token shown once: the read-only field, Salin, and the `Authorization:
 * Bearer` usage line. Shared by the add page's token panel and the Ganti token
 * dialog, so both copy the same way.
 *
 * `navigator.clipboard` exists only on a secure origin, and the site is plain
 * http on the LAN, so the selection fallback is the path that normally runs;
 * failing both says so rather than doing nothing.
 */
function TokenBox({ token }: { token: string }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const [copied, setCopied] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  async function copy() {
    let done = false;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(token);
        done = true;
      }
    } catch {
      done = false;
    }
    if (!done && input.current) {
      input.current.select();
      done = document.execCommand("copy");
    }
    if (!done) {
      pushToast("error", t.igCopyFail, t.igCopyManual);
      return;
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  }

  return (
    <>
      <p className="text-sm text-(--text-secondary)">
        {t.igShownOnceA} <b>{t.igShownOnceB}</b> {t.igShownOnceC}{" "}
        <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>.
      </p>
      <div className="mt-4 flex items-center gap-2">
        <Input
          ref={input}
          readOnly
          aria-label={t.cmToken}
          value={token}
          className="font-mono text-xs"
          onFocus={(e) => e.target.select()}
        />
        <Button variant="secondary" onClick={copy}>
          {copied ? <Check /> : <Copy />}
          {copied ? t.cmCopied : t.cmCopy}
        </Button>
      </div>
    </>
  );
}

export { TokenBox };
