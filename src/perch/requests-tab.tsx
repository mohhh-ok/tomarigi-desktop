// The Requests tab (docs/design/requests.md "Requests"): one row per thing the user asked an agent to do, with where it
// stands now, the session it was asked in and the sessions it was handed to. A row jumps to its session's pane
import { MdCheck, MdClose } from "react-icons/md";
import { t } from "@/lib/i18n";
import type { RequestStatus, ShownLink, ShownRequest } from "@/lib/requests";
import { stateLabel } from "./bird-glyph";

function statusWord(r: ShownRequest): string {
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
  if (!r.reason) return undefined;
  if (r.reason.kind === "ended") return t("requestSessionEnded");
  if (r.reason.kind === "marked") return t("requestMarkedDone");
  return r.status === "stuck" || r.status === "done" ? r.reason.text : undefined;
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
  const status: RequestStatus = r.status;
  return (
    <li
      className={`request${can ? " focusable" : ""}`}
      data-status={r.stateless ? undefined : status}
      {...jumpProps(r.row.viewId, onFocus, can)}
    >
      <div className="request-main">
        <span className="request-text" title={r.row.text}>
          {r.row.text}
        </span>
        {!r.stateless && (
          <span className="request-state">
            {statusWord(r)}
            {status === "going" && (
              <span className="live-dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            )}
          </span>
        )}
        <span className="request-actions">
          {status !== "done" && !r.stateless && (
            <button
              type="button"
              className="request-action"
              title={t("requestMarkDoneButton")}
              aria-label={t("requestMarkDoneButton")}
              onClick={(e) => {
                e.stopPropagation();
                onMarkDone(r.row.id);
              }}
            >
              <MdCheck aria-hidden />
            </button>
          )}
          <button
            type="button"
            className="request-action"
            title={t("requestRemoveButton")}
            aria-label={t("requestRemoveButton")}
            onClick={(e) => {
              e.stopPropagation();
              onRemove(r.row.id);
            }}
          >
            <MdClose aria-hidden />
          </button>
        </span>
      </div>
      {reason && <div className="request-reason">{reason}</div>}
      <div className="request-session">
        {r.row.session}
        {r.ended && r.reason?.kind !== "ended" && <span className="request-ended"> · {t("requestSessionEndedShort")}</span>}
      </div>
      {r.links.length > 0 && (
        <ul className="request-links">
          {r.links.map((l) => {
            const linkCan = l.status !== "ended" && canFocus(l.viewId);
            return (
              <li
                key={l.viewId}
                className={`request-link${linkCan ? " focusable" : ""}`}
                data-status={l.status}
                {...jumpProps(l.viewId, onFocus, linkCan)}
                // The row's own click would jump to the session it was asked in
                onClick={(e) => {
                  e.stopPropagation();
                  if (linkCan) onFocus(l.viewId);
                }}
              >
                <span className="request-link-name">{l.name}</span>
                <span className="request-link-state">{linkWord(l)}</span>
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
          <p>{t("requestsSetupNote")}</p>
          <button type="button" className="small" onClick={onOpenAiSettings}>
            {t("conciergeSetupButton")}
          </button>
        </div>
      )}
      {requests.length === 0 ? (
        <div className="empty">{t("requestsEmpty")}</div>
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
