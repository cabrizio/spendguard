"use client";
import { useEffect, useRef, useState } from "react";
import { invitationRequest } from "../request";

export default function Join() {
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = location.hash.slice(1);
    history.replaceState(history.state, "", location.pathname);
    invitationRequest({ action: "prepare", token }).then((response) => {
      if (response?.ok) location.replace("/invitations/accept");
      else setFailed(true);
    });
  }, []);
  return (
    <main className="mx-auto max-w-lg p-6">
      {failed ? (
        <p role="alert">
          Couldn’t open this invitation. Check your connection and reopen the
          email link.
        </p>
      ) : (
        <p role="status">Opening your invitation…</p>
      )}
    </main>
  );
}
