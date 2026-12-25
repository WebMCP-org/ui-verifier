import { useEffect, useRef, useState } from "react";
import { addons } from "storybook/manager-api";
import {
  FORCE_REMOUNT,
  UPDATE_STORY_ARGS,
  UPDATE_GLOBALS,
  STORY_ERRORED,
  STORY_THREW_EXCEPTION,
} from "storybook/internal/core-events";
import { isReport, sameRun, type Report, type Identity } from "../../policy/report.ts";
import { events, type Ready } from "../channel.ts";

export function useVerification(storyId: string) {
  const channel = addons.getChannel();
  const [display, setDisplay] = useState<{ report?: Report; message: string }>({
    message: "Waiting for the preview…",
  });
  const replay = useRef<() => void>(() => {});
  const cancelCheck = useRef<() => void>(() => {});
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    let pending: Identity | undefined;
    let timer: number;
    function cancel() {
      clearTimeout(timer);
      setChecking(false);
      if (pending) channel.emit(events.cancel, pending);
      pending = undefined;
    }
    function reset(label = "Waiting for the preview…") {
      cancel();
      setDisplay({ message: label });
      timer = window.setTimeout(() => {
        cancel();
        setDisplay({
          message: "Unknown · No reply within 30 seconds. Check the preview and replay.",
        });
      }, 30000);
    }
    function request(key: Ready) {
      if (key.storyId !== storyId || !key.inputRevision) return;
      reset("Checking the current story…");
      pending = { ...key, runId: crypto.randomUUID() };
      setChecking(true);
      channel.emit(events.check, pending);
    }
    function receive(result: unknown) {
      if (!pending || !sameRun(pending, result)) return;
      if (!isReport(result)) return failed(pending);
      pending = undefined;
      clearTimeout(timer);
      setChecking(false);
      setDisplay({ report: result, message: "" });
    }
    function failed(id?: Identity) {
      if (id && (!pending || !sameRun(pending, id))) return;
      cancel();
      setDisplay({
        message: "Error · The preview could not finish verification. Check the story and replay.",
      });
    }
    const listeners = {
      [events.ready]: request,
      [events.result]: receive,
      [events.failure]: failed,
      [events.changed]: (id: string) => {
        if (storyId === id) reset();
      },
      [UPDATE_STORY_ARGS]: ({ storyId: id }: { storyId: string }) => {
        if (id === storyId) reset();
      },
      [UPDATE_GLOBALS]: () => reset(),
      [STORY_ERRORED]: () => failed(),
      [STORY_THREW_EXCEPTION]: () => failed(),
    };
    for (const [event, listener] of Object.entries(listeners)) channel.on(event, listener);
    cancelCheck.current = () => {
      cancel();
      setDisplay({ message: "Cancelled. Replay to run the checks again." });
    };
    replay.current = () => {
      reset("Replaying the story…");
      channel.emit(FORCE_REMOUNT, { storyId });
    };
    reset();
    channel.emit(events.query, storyId);
    return () => {
      cancel();
      for (const [event, listener] of Object.entries(listeners)) channel.off(event, listener);
    };
  }, [storyId, channel]);
  return {
    ...display,
    // Clipboard permission can settle after Replay or a preview update.
    notify: (result: Report, message: string) => {
      setDisplay((current) => (current.report === result ? { report: result, message } : current));
    },
    checking,
    cancel: () => cancelCheck.current(),
    replay: () => replay.current(),
  };
}
