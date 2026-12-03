"use client";

import { useEffect, useState } from "react";
import { interactiveReportDocument } from "@/lib/interactive-report";

function documentNonce() {
  // A srcdoc frame inherits the portal's CSP. Feed the document nonce only
  // to the fixed runtime tag; the frame has its own, narrower script hash.
  const nonce = [...document.scripts].find(script => script.nonce)?.nonce;
  return nonce || btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
}

export default function InteractiveReportFrame({ content, title, className }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    let active = true;
    async function prepare() {
      try {
        const html = await interactiveReportDocument(content, documentNonce());
        if (active) setState({ content, html });
      } catch {
        if (active) setState({ content, html: null });
      }
    }
    void prepare();
    return () => { active = false; };
  }, [content]);

  if (state?.content !== content) return <p role="status">Preparing interactive view…</p>;
  if (!state.html) return <p role="status">Interactive view unavailable. Open Data &amp; charts to review the saved report.</p>;
  return <iframe
    className={className}
    sandbox="allow-scripts"
    referrerPolicy="no-referrer"
    title={title + " interactive report"}
    srcDoc={state.html}
  />;
}

