"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getStorageInfo } from "@/lib/storage";
import type { OPFSStatus } from "@/lib/fs";

export function BrowserWarning() {
  const [showWarning, setShowWarning] = useState(false);
  const [status, setStatus] = useState<OPFSStatus>("available");
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const wasDismissed = sessionStorage.getItem("browser-warning-dismissed");
    if (wasDismissed) {
      setDismissed(true);
      return;
    }

    async function checkSupport() {
      const info = await getStorageInfo();
      setStatus(info.opfs);
      // Projects in the PC folder do not use browser storage, so OPFS availability does not matter.
      setShowWarning(info.backend !== "disk" && info.opfs !== "available");
    }

    checkSupport();
  }, []);

  const handleDismiss = () => {
    sessionStorage.setItem("browser-warning-dismissed", "true");
    setDismissed(true);
  };

  if (!showWarning || dismissed) {
    return null;
  }

  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] w-[calc(100%-2rem)] max-w-2xl animate-in fade-in slide-in-from-top-2 duration-300">
      <Alert variant={status === "insecure-context" ? "default" : "destructive"} className="shadow-lg border-2">
        <AlertTriangle className="h-5 w-5" />
        {status === "insecure-context" ? (
          <>
            <AlertTitle className="flex items-center justify-between pr-8">
              Saving to IndexedDB on this network address
            </AlertTitle>
            <AlertDescription>
              <p className="mb-2">
                This page is open over plain HTTP at {typeof window !== "undefined" ? window.location.host : "a network address"}. Browsers only allow the Origin Private File System (OPFS) on HTTPS or localhost, so projects here are saved in IndexedDB. Your browser is fine; saving, loading and reloading work normally.
              </p>
              <p className="mt-2 text-xs">
                Browser storage is separate for each address: projects saved at http://localhost or http://127.0.0.1 are not listed here, and the reverse.
              </p>
            </AlertDescription>
          </>
        ) : (
          <>
            <AlertTitle className="flex items-center justify-between pr-8">
              Browser Partially Supported
            </AlertTitle>
            <AlertDescription>
              <p className="mb-2">
                {status === "no-api"
                  ? "Your browser does not support the Origin Private File System (OPFS), so projects are being saved to IndexedDB as a fallback. This may have performance implications."
                  : "The Origin Private File System (OPFS) could not be written to (for example in private browsing or with storage blocked), so projects are being saved to IndexedDB as a fallback."}
              </p>
              <p className="mt-2 text-xs">
                For the best experience, use the latest Chrome, Edge, or Safari, not in private browsing mode.
              </p>
            </AlertDescription>
          </>
        )}
        <button
          onClick={handleDismiss}
          className="absolute top-3 right-3 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          aria-label="Dismiss warning"
        >
          <X className="h-4 w-4" />
        </button>
      </Alert>
    </div>
  );
}