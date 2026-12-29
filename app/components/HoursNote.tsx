"use client";

// One plain line when the free room is closed right now. Hours come from
// /api/hours (the same values the route enforces); falls back to the defaults
// if that call fails. Renders nothing during the open hours.
import { useEffect, useState } from "react";
import { freeHours, hoursNotice } from "@/lib/hours";

export default function HoursNote({ style }: { style?: React.CSSProperties }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const fallback = freeHours({});
    fetch("/api/hours")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((j: { open?: number; close?: number; nightGated?: boolean } | null) => {
        if (!live) return;
        const cfg = j
          ? {
              open: j.open ?? fallback.open,
              close: j.close ?? fallback.close,
              nightGateAfter: j.nightGated ? 0 : null,
            }
          : fallback;
        setText(hoursNotice(new Date(), cfg));
      });
    return () => {
      live = false;
    };
  }, []);
  if (!text) return null;
  return (
    <div
      data-testid="hours-note"
      style={{
        font: "500 13px/1.45 var(--font-body)",
        color: "#6b655a",
        ...style,
      }}
    >
      {text}
    </div>
  );
}
