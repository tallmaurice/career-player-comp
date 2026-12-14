"use client";
import { useEffect, useRef } from "react";
import { trackFromCard } from "@/lib/fromCard";

export default function FromCardTracker() {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    trackFromCard();
  }, []);
  return null;
}
