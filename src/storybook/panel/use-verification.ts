import { useEffect, useRef, useState } from "react";
import { addons, useStorybookApi } from "storybook/manager-api";
import {
  FORCE_REMOUNT,
  UPDATE_STORY_ARGS,
  RESET_STORY_ARGS,
  UPDATE_GLOBALS,
  STORY_ERRORED,
  STORY_THREW_EXCEPTION,
} from "storybook/internal/core-events";
import { isReport, sameRun, type Report, type Identity } from "../../policy/report.ts";
import { events, type Ready } from "../channel.ts";

export function useVerification(storyId: string, refId?: string) {
  const api = useStorybookApi();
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
    // Storybook sends untargeted events to whichever frame is visible at
    // delivery time. The previous frame can still be tearing down.
    const target = refId ?? "storybook_internal";
    function send(event: string, data: Identity | { storyId: string }) {
      api.emit(event, { ...data, options: { target } });
    }
    function cancel() {
      clearTimeout(timer);
      setChecking(false);
      if (pending) send(events.cancel, pending);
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
      send(events.check, pending);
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
    // Storybook binds the sending frame's identity to the listener. A hidden
    // frame can finish later with exactly the same story ID.
    function subscribe<T>(event: string, listener: (value: T) => void) {
      function selected(this: { refId?: string }, value: T) {
        if (this.refId === refId) listener(value);
      }
      channel.on(event, selected);
      return () => channel.off(event, selected);
    }
    // Manager-originated argument changes carry the destination in options,
    // while preview-originated notifications carry the source on the event.
    function argsChanged(
      this: { refId?: string },
      value: { storyId: string; options?: { target?: string } },
    ) {
      if (value.storyId !== storyId) return;
      const destination = this.refId ?? value.options?.target;
      if (destination === refId) reset();
    }
    channel.on(UPDATE_STORY_ARGS, argsChanged);
    channel.on(RESET_STORY_ARGS, argsChanged);
    const subscriptions = [
      subscribe(events.ready, request),
      subscribe(events.result, receive),
      subscribe(events.failure, failed),
      subscribe(events.changed, (id: string) => {
        if (storyId === id) reset();
      }),
      () => channel.off(UPDATE_STORY_ARGS, argsChanged),
      () => channel.off(RESET_STORY_ARGS, argsChanged),
      subscribe(UPDATE_GLOBALS, () => reset()),
      subscribe(STORY_ERRORED, () => failed()),
      subscribe(STORY_THREW_EXCEPTION, () => failed()),
    ];
    cancelCheck.current = () => {
      cancel();
      setDisplay({ message: "Cancelled. Replay to run the checks again." });
    };
    replay.current = () => {
      reset("Replaying the story…");
      send(FORCE_REMOUNT, { storyId });
    };
    reset();
    channel.emit(events.query, storyId);
    return () => {
      cancel();
      for (const remove of subscriptions) remove();
    };
  }, [storyId, channel, refId, api]);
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
