// The Requests tab (docs/design/requests.md "Requests"): one row per thing the user asked an agent to do, with where it
// stands now, the session it was asked in and the sessions it was handed to. A row jumps to its session's pane
import type { ReactNode } from "react";
import { MdCheck, MdClose } from "react-icons/md";
import { t, uiLanguage } from "@/lib/i18n";
import { hasPhrases, phraseBreaks } from "@/lib/phrase-break";
import type { ShownLink, ShownRequest } from "@/lib/requests";
import { stateLabel } from "./bird-glyph";

function statusWord(r: ShownRequest): string {
  if (r.stateless) return t("requestEarlier");
  if (r.status === "reply") return stateLabel("waiting", true);
  if (r.status === "going") return stateLabel("working", false);
  if (r.status === "stuck") return t("requestStuck");
  if (r.status === "unknown") return t("requestUnknown");
  return r.row.ai === "called_off" && !r.row.marked ? t("requestCalledOff") : stateLabel("done", false);
}

function linkWord(l: ShownLink): string {
  if (l.status === "ended") return t("requestSessionEndedShort");
  return stateLabel(l.status === "reply" ? "waiting" : l.status === "working" ? "working" : "done", l.status === "reply");
}

function reasonText(r: ShownRequest): string | undefined {
  if (r.status === "unknown") return t("requestUnknownReason");
  if (!r.reason) return undefined;
  if (r.reason.kind === "ended") return t("requestSessionEnded");
  if (r.reason.kind === "marked") return t("requestMarkedDone");
  return r.status === "stuck" || r.status === "done" ? r.reason.text : undefined;
}

/** A sentence that breaks only between phrases in Japanese and Chinese, as the Concierge tab's bubble does */
function Sentence({ text }: { text: string }) {
  return <span data-phrased={hasPhrases(text) ? "" : undefined}>{phraseBreaks(text, uiLanguage())}</span>;
}

/** Jumps on a click or Enter; a control inside stops the jump */
function jumpProps(id: string, onFocus: (id: string) => void, can: boolean) {
  if (!can) return {};
  return {
    role: "button",
    tabIndex: 0,
    onClick: () => onFocus(id),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      onFocus(id);
    },
  };
}

function RowAction({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className="request-action"
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onPress();
      }}
    >
      {children}
    </button>
  );
}

/** The state word, then the session's name: the same order for the row and for each session it was handed to */
function StateAndSession({ status, word, name, dots }: { status: string; word: string; name: string; dots: boolean }) {
  return (
    <>
      <span className="request-state" data-status={status}>
        {word}
        {dots && (
          <span className="live-dots" aria-hidden>
            <i />
            <i />
            <i />
          </span>
        )}
      </span>
      <span className="request-session">{name}</span>
    </>
  );
}

function RequestItem({
  r,
  onFocus,
  canFocus,
  onMarkDone,
  onRemove,
}: {
  r: ShownRequest;
  onFocus: (id: string) => void;
  canFocus: (id: string) => boolean;
  onMarkDone: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const can = !r.ended && canFocus(r.row.viewId);
  const reason = reasonText(r);
  const sessionName = r.ended && r.reason?.kind !== "ended" ? `${r.row.session} · ${t("requestSessionEndedShort")}` : r.row.session;
  return (
    <li
      className={`request${can ? " focusable" : ""}`}
      data-status={r.stateless ? "earlier" : r.status}
      {...jumpProps(r.row.viewId, onFocus, can)}
    >
      <div className="request-text" title={r.row.text}>
        {r.row.text}
      </div>
      {/* The state and the session under the text, so the text keeps the row's whole width; the row's buttons sit at
          the end of this line, so they never cover the text */}
      <div className="request-meta">
        <StateAndSession
          status={r.stateless ? "earlier" : r.status}
          word={statusWord(r)}
          name={sessionName}
          dots={!r.stateless && r.status === "going"}
        />
        <span className="request-actions">
          {r.status !== "done" && !r.stateless && (
            <RowAction label={t("requestMarkDoneButton")} onPress={() => onMarkDone(r.row.id)}>
              <MdCheck aria-hidden />
            </RowAction>
          )}
          <RowAction label={t("requestRemoveButton")} onPress={() => onRemove(r.row.id)}>
            <MdClose aria-hidden />
          </RowAction>
        </span>
      </div>
      {reason && <div className="request-reason">{reason}</div>}
      {r.links.length > 0 && (
        <ul className="request-links">
          {r.links.map((l) => {
            const linkCan = l.status !== "ended" && canFocus(l.viewId);
            return (
              <li
                key={l.viewId}
                className={`request-link${linkCan ? " focusable" : ""}`}
                {...jumpProps(l.viewId, onFocus, linkCan)}
                // The row's own click would jump to the session it was asked in
                onClick={(e) => {
                  e.stopPropagation();
                  if (linkCan) onFocus(l.viewId);
                }}
              >
                <StateAndSession status={l.status} word={linkWord(l)} name={l.name} dots={l.status === "working"} />
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

export function RequestsTab({
  requests,
  hasProvider,
  onOpenAiSettings,
  onFocus,
  canFocus,
  onMarkDone,
  onRemove,
}: {
  requests: ShownRequest[];
  hasProvider: boolean;
  onOpenAiSettings: () => void;
  onFocus: (id: string) => void;
  canFocus: (id: string) => boolean;
  onMarkDone: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="requests">
      <h2 className="requests-heading">{t("tabRequestsLabel")}</h2>
      {!hasProvider && (
        <div className="requests-setup">
          <p>
            <Sentence text={t("requestsSetupNote")} />
          </p>
          <button type="button" className="small" onClick={onOpenAiSettings}>
            {t("conciergeSetupButton")}
          </button>
        </div>
      )}
      {requests.length === 0 ? (
        <p className="requests-empty">
          <Sentence text={t("requestsEmpty")} />
        </p>
      ) : (
        <ul className="request-list">
          {requests.map((r) => (
            <RequestItem
              key={r.row.id}
              r={r}
              onFocus={onFocus}
              canFocus={canFocus}
              onMarkDone={onMarkDone}
              onRemove={onRemove}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
