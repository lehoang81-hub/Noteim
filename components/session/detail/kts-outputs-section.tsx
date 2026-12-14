"use client";

import { PencilRuler, Play, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/feedback";
import { isNeedsProfileData, type NeedsProfileOutputData, type SessionOutputRecord } from "@/lib/outputs/types";

function formatSecShort(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

/** Dòng kèm bằng chứng: câu khách nói + nút "Nghe lại đoạn này" seek đúng mốc. */
function EvidenceLine({
  quote,
  timestampSec,
  speaker,
  speakerNamed,
  canPlay,
  onSeek,
  onPlay,
}: {
  quote: string;
  timestampSec: number;
  speaker: string | null;
  speakerNamed: boolean;
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
  onPlay?: () => void;
}) {
  const t = useTranslations("kts");
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-caption text-ink-3">
      <span className="min-w-0 flex-1 basis-52 italic">
        &ldquo;{quote}&rdquo;
        {speakerNamed && speaker ? ` — ${speaker}` : ""}
      </span>
      <button
        type="button"
        data-testid="kts-play-source"
        data-start-sec={timestampSec}
        disabled={!canPlay}
        onClick={() => {
          onSeek?.(timestampSec);
          onPlay?.();
        }}
        className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-control px-2 text-caption text-ink-3 underline-offset-2 hover:bg-surface-2 hover:text-ink hover:underline disabled:opacity-50"
      >
        <Play aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
        {t("playSegment")} ({formatSecShort(timestampSec)})
      </button>
    </div>
  );
}

function VerifyChip({ label }: { label: string }) {
  return (
    <span
      data-testid="kts-verify-chip"
      className="inline-flex items-center rounded-pill border border-line bg-surface-2 px-2 py-0.5 text-caption font-medium text-ink-2"
    >
      {label}
    </span>
  );
}

function evidenceOf(data: NeedsProfileOutputData, path: string) {
  return data.evidence_index[path] ?? null;
}

function EvidenceEntry({
  data,
  path,
  canPlay,
  onSeek,
}: {
  data: NeedsProfileOutputData;
  path: string;
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
}) {
  const ev = evidenceOf(data, path);
  if (!ev) return null;
  return (
    <EvidenceLine
      quote={ev.quote}
      timestampSec={ev.timestamp_sec}
      speaker={ev.speaker}
      speakerNamed={ev.speaker_named}
      canPlay={canPlay}
      onSeek={onSeek}
    />
  );
}

/**
 * P3-01 — Màn xem hồ sơ nhu cầu `needs_profile` CHỈ ĐỌC của Gói KTS.
 * Từng mục kèm câu khách nói + nút "Nghe lại đoạn này" (seek đúng mốc); chip
 * "Cần xác nhận" khi khóa không nằm trong bảng Archi-Flow (key === null);
 * khối mâu thuẫn chỉ ghi lập trường; khối cần kiểm tra lô đất; dòng bản nháp
 * LUÔN hiện. KHÔNG có sửa trường/Word/Zalo (P3-02) và KHÔNG gửi Archi-Flow (P3-03).
 */
export function KtsOutputsSection({
  needsOutputs,
  canPlay,
  onSeek,
  onChanged,
  onDelete,
  deletingId,
  generating,
  onGenerate,
}: {
  detail: unknown;
  needsOutputs: SessionOutputRecord[];
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
  onChanged: () => void;
  onDelete: (id: string) => void;
  deletingId: string | null;
  generating: boolean;
  onGenerate: () => void;
}) {
  const t = useTranslations("kts");
  const ready = needsOutputs.find((o) => o.status === "ready");
  const data: NeedsProfileOutputData | null =
    ready && isNeedsProfileData(ready.kind, ready.data) ? ready.data : null;

  return (
    <section className="space-y-3" data-testid="kts-outputs-section">
      {/* Dòng bản nháp LUÔN hiện (kể cả khi chưa có hồ sơ) */}
      <div
        data-testid="kts-disclaimer"
        className="rounded-block border border-line bg-surface-2 px-3 py-2 text-caption text-ink-2"
      >
        {t("draftDisclaimer")}
      </div>

      {!data ? (
        <div className="rounded-card border border-line bg-surface p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h2 className="text-body font-semibold text-ink">{t("profileTitle")}</h2>
              <p className="text-caption text-ink-2">{t("profileDesc")}</p>
            </div>
            <Button
              variant="primary"
              disabled={generating}
              aria-busy={generating}
              data-testid="kts-generate-btn"
              onClick={onGenerate}
              className="shrink-0"
            >
              {generating ? (
                <RefreshCw aria-hidden={true} className="size-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <PencilRuler aria-hidden={true} className="size-4" strokeWidth={1.75} />
              )}
              {generating ? t("generating") : t("generateBtn")}
            </Button>
          </div>
          {needsOutputs.some((o) => o.status === "failed") ? (
            <Banner kind="expiring" className="mt-3">
              {t("generateFailed")}
            </Banner>
          ) : null}
        </div>
      ) : (
        <article
          data-testid="kts-profile-card"
          data-output-id={ready!.id}
          className="rounded-card border border-line bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <h2 className="text-body font-semibold text-ink">{t("profileTitle")}</h2>
            <div className="flex items-center gap-1.5">
              {data.speaker_reliability === "low" ? (
                <span
                  data-testid="kts-speaker-unreliable"
                  className="rounded-control bg-surface-2 px-2 py-0.5 text-caption text-tag-risk"
                >
                  {t("speakerUnreliable")}
                </span>
              ) : null}
              <Button
                variant="ghost"
                disabled={deletingId === ready!.id}
                onClick={() => {
                  onDelete(ready!.id);
                  onChanged();
                }}
              >
                {t("delete")}
              </Button>
            </div>
          </div>

          <div className="mt-3 space-y-4 text-small text-ink-2">
            {/* Thành viên nhà */}
            {(() => {
              const members = Object.entries(data.members).filter(([, v]) => v !== null) as Array<[string, number]>;
              return members.length > 0 ? (
                <div>
                  <h3 className="font-semibold text-ink">{t("membersTitle")}</h3>
                  <p>
                    {members
                      .map(([k, v]) => `${t(`member_${k}`)}: ${v}`)
                      .join(", ")}
                  </p>
                  <EvidenceEntry data={data} path={`members.${members[0][0]}`} canPlay={canPlay} onSeek={onSeek} />
                </div>
              ) : null;
            })()}

            {/* Ai quyết, ai góp ý */}
            {data.member_roles.length > 0 ? (
              <div>
                <h3 className="font-semibold text-ink">{t("rolesTitle")}</h3>
                <ul className="mt-1 space-y-1">
                  {data.member_roles.map((r, i) => (
                    <li key={`role-${i}`}>
                      <span className="text-ink">
                        {r.label}
                        {r.decision_role ? ` — ${t(`decision_${r.decision_role === "quyết" ? "decide" : "advise"}`)}` : ""}
                      </span>
                      <EvidenceEntry data={data} path={`member_roles[${i}]`} canPlay={canPlay} onSeek={onSeek} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Sin hoạt hằng ngày — chỉ giá trị trong bảng khóa */}
            {(() => {
              const dailyEntries = Object.entries(data.daily).filter(([, v]) => v !== null) as Array<[string, string]>;
              return dailyEntries.length > 0 ? (
                <div>
                  <h3 className="font-semibold text-ink">{t("dailyTitle")}</h3>
                  <p>
                    {dailyEntries.map(([k, v]) => `${t(`daily_${k}`)}: ${v}`).join(", ")}
                  </p>
                  <EvidenceEntry data={data} path={`daily.${dailyEntries[0][0]}`} canPlay={canPlay} onSeek={onSeek} />
                </div>
              ) : null;
            })()}

            {/* Ưu tiên — nguyên văn + khóa (key null → chip cần xác nhận) */}
            {data.priorities.length > 0 ? (
              <div>
                <h3 className="font-semibold text-ink">{t("prioritiesTitle")}</h3>
                <ol className="mt-1 space-y-1">
                  {data.priorities.map((pr, i) => (
                    <li key={`pr-${i}`}>
                      <span className="text-ink">
                        {i + 1}. {pr.label}
                      </span>{" "}
                      {pr.key === null ? <VerifyChip label={t("needsVerify")} /> : null}
                      <EvidenceEntry data={data} path={`priorities[${i}]`} canPlay={canPlay} onSeek={onSeek} />
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            {/* Không gian */}
            {data.spaces.length > 0 ? (
              <div>
                <h3 className="font-semibold text-ink">{t("spacesTitle")}</h3>
                <ul className="mt-1 space-y-1">
                  {data.spaces.map((sp, i) => (
                    <li key={`sp-${i}`}>
                      <span className="text-ink">
                        {sp.label}
                        {sp.stance ? ` — ${t(`stance_${sp.stance}`)}` : ""}
                      </span>{" "}
                      {sp.key === null ? <VerifyChip label={t("needsVerify")} /> : null}
                      <EvidenceEntry data={data} path={`spaces[${i}]`} canPlay={canPlay} onSeek={onSeek} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Ngân sách — chỉ số tiền tìm thấy trong bản chép */}
            {data.budget.total_vnd !== null || data.budget.category_hints_vnd.length > 0 || data.budget.cut_first ? (
              <div>
                <h3 className="font-semibold text-ink">{t("budgetTitle")}</h3>
                {data.budget.total_vnd !== null ? (
                  <div>
                    <p>
                      {t("budgetTotal")}: {new Intl.NumberFormat("vi-VN").format(data.budget.total_vnd)} đ
                    </p>
                    <EvidenceEntry data={data} path="budget.total_vnd" canPlay={canPlay} onSeek={onSeek} />
                  </div>
                ) : (
                  <p>{t("budgetNoTotal")}</p>
                )}
                {data.budget.category_hints_vnd.length > 0 ? (
                  <ul className="mt-1 space-y-1">
                    {data.budget.category_hints_vnd.map((h, i) => (
                      <li key={`hint-${i}`}>
                        <span className="text-ink">
                          {h.label}
                          {h.amount_vnd !== null ? `: ${new Intl.NumberFormat("vi-VN").format(h.amount_vnd)} đ` : ""}
                        </span>{" "}
                        {h.key === null ? <VerifyChip label={t("needsVerify")} /> : null}
                        <EvidenceEntry
                          data={data}
                          path={`budget.category_hints_vnd[${i}]`}
                          canPlay={canPlay}
                          onSeek={onSeek}
                        />
                      </li>
                    ))}
                  </ul>
                ) : null}
                {data.budget.cut_first ? (
                  <p className="mt-1">
                    {t("cutFirstTitle")}: {data.budget.cut_first}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Ghi chú nguyên văn */}
            {data.notes.not_accept || data.notes.current_home ? (
              <div>
                <h3 className="font-semibold text-ink">{t("notesTitle")}</h3>
                {data.notes.not_accept ? (
                  <div>
                    <p className="text-ink">{data.notes.not_accept}</p>
                    <EvidenceEntry data={data} path="notes.not_accept" canPlay={canPlay} onSeek={onSeek} />
                  </div>
                ) : null}
                {data.notes.current_home ? (
                  <div>
                    <p className="text-ink">{data.notes.current_home}</p>
                    <EvidenceEntry data={data} path="notes.current_home" canPlay={canPlay} onSeek={onSeek} />
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Lô đất — chỉ điều khách nói + danh sách cần kiểm */}
            {data.site.stated_facts.length > 0 || data.site.needs_verification.length > 0 ? (
              <div data-testid="kts-site-verification">
                <h3 className="font-semibold text-ink">{t("siteTitle")}</h3>
                <ul className="mt-1 space-y-1">
                  {data.site.stated_facts.map((f, i) => (
                    <li key={`fact-${i}`}>
                      <span className="text-ink">{f.text}</span>
                      <EvidenceEntry data={data} path={`site.stated_facts[${i}]`} canPlay={canPlay} onSeek={onSeek} />
                    </li>
                  ))}
                </ul>
                {data.site.needs_verification.length > 0 ? (
                  <p className="mt-1 text-caption">
                    {t("siteVerifyIntro")} {data.site.needs_verification.join(", ")}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Mâu thuẫn — chỉ lập trường, không phán đúng sai */}
            {data.conflicts.length > 0 ? (
              <div data-testid="kts-conflicts-block">
                <h3 className="font-semibold text-ink">{t("conflictsTitle")}</h3>
                {data.conflicts.map((c, ci) => (
                  <div key={`cf-${ci}`} className="mt-1">
                    <p className="font-medium text-ink">{c.topic}</p>
                    <ul className="space-y-1">
                      {c.positions.map((p, pi) => (
                        <li key={`pos-${pi}`}>
                          <span className="text-ink">
                            {p.who ? `${p.who}: ` : ""}
                            {p.wants}
                          </span>
                          <EvidenceEntry
                            data={data}
                            path={`conflicts[${ci}].positions[${pi}]`}
                            canPlay={canPlay}
                            onSeek={onSeek}
                          />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </article>
      )}
    </section>
  );
}
