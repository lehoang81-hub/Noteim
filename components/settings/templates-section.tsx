"use client";

import { ArrowDown, ArrowUp, Check, Copy, Pencil, Plus, Star, Trash2, X } from "lucide-react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { templateName, sectionTitle } from "@/lib/data/localize";
import { data, useData, useIsRemoteSession, type Template } from "@/lib/data";
import {
  isUserTemplateId,
  MAX_CUSTOM_SECTIONS,
  MAX_SECTION_HINT_LEN,
  MAX_SECTION_TITLE_LEN,
  MAX_TEMPLATE_NAME_LEN,
  MAX_USER_TEMPLATES,
  type UserTemplateRecord,
  type UserTemplateSection,
} from "@/lib/templates/user-templates";

/*
 * Mẫu tóm tắt (M4-03 + P1.6 C):
 * - Xem mẫu có sẵn, bật tắt/đổi thứ tự mục.
 * - Nhân bản bất kỳ mẫu có sẵn nào để tạo mẫu tùy chỉnh của riêng người dùng
 *   (tối đa 10 mẫu/người, đổi tên/thứ tự/ẩn mục, thêm tối đa 5 mục tự đặt, đặt làm mặc định).
 */

type EditorState = {
  mode: "create" | "edit";
  id?: string;
  baseTemplateId: string;
  name: string;
  sections: UserTemplateSection[];
};

export function TemplatesSection() {
  const t = useTranslations("settings");
  const locale = useLocale();
  const toast = useToast();
  const isRemote = useIsRemoteSession();
  const me = useData(() => data.account.me(), []);
  const templates = useData(() => data.account.templates(), []);
  const [openId, setOpenId] = useState<string | null>(null);

  const [userTemplates, setUserTemplates] = useState<UserTemplateRecord[]>([]);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [newSecTitle, setNewSecTitle] = useState("");
  const [newSecHint, setNewSecHint] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<UserTemplateRecord | null>(null);

  const loadUserTemplates = useCallback(async () => {
    if (!isRemote) return;
    try {
      const res = await fetch("/api/data/user-templates", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as { templates?: UserTemplateRecord[] };
      setUserTemplates(json.templates ?? []);
    } catch {
      // Giữ nguyên danh sách hiện tại
    }
  }, [isRemote]);

  useEffect(() => {
    if (!isRemote) return;
    let alive = true;
    void fetch("/api/data/user-templates", {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { templates?: UserTemplateRecord[] } | null) => {
        if (alive && json?.templates) setUserTemplates(json.templates);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isRemote]);

  async function saveSections(tpl: Template, sections: Template["sections"]) {
    try {
      await data.account.updateTemplate(tpl.id, { sections });
    } catch {
      toast.show({ tone: "error", message: t("saveError") });
    }
  }

  function move(tpl: Template, index: number, delta: -1 | 1) {
    const next = [...tpl.sections];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    void saveSections(tpl, next);
  }

  function openCloneEditor(base: Template) {
    setCustomError(null);
    setNewSecTitle("");
    setNewSecHint("");
    setEditor({
      mode: "create",
      baseTemplateId: base.id,
      name: `${templateName(base, locale)} (1)`.slice(0, MAX_TEMPLATE_NAME_LEN),
      sections: base.sections.map((s) => ({
        id: s.id,
        title: sectionTitle(s, locale).slice(0, MAX_SECTION_TITLE_LEN),
        enabled: s.enabled,
        custom: false,
      })),
    });
  }

  function openEditEditor(ut: UserTemplateRecord) {
    setCustomError(null);
    setNewSecTitle("");
    setNewSecHint("");
    setEditor({
      mode: "edit",
      id: ut.id,
      baseTemplateId: ut.base_template_id,
      name: ut.name,
      sections: ut.sections.map((s) => ({ ...s })),
    });
  }

  function addCustomSectionToEditor() {
    if (!editor) return;
    const title = newSecTitle.trim().slice(0, MAX_SECTION_TITLE_LEN);
    const hint = newSecHint.trim().slice(0, MAX_SECTION_HINT_LEN);
    if (!title) return;
    const customCount = editor.sections.filter((s) => s.custom).length;
    if (customCount >= MAX_CUSTOM_SECTIONS) return;
    const id = `custom_${Date.now().toString(36)}_${customCount + 1}`;
    setEditor({
      ...editor,
      sections: [
        ...editor.sections,
        { id, title, enabled: true, custom: true, ...(hint ? { hint } : {}) },
      ],
    });
    setNewSecTitle("");
    setNewSecHint("");
  }

  function moveEditorSection(index: number, delta: -1 | 1) {
    if (!editor) return;
    const target = index + delta;
    if (target < 0 || target >= editor.sections.length) return;
    const next = [...editor.sections];
    [next[index], next[target]] = [next[target], next[index]];
    setEditor({ ...editor, sections: next });
  }

  async function saveEditor() {
    if (!editor || savingCustom) return;
    setSavingCustom(true);
    setCustomError(null);
    try {
      const url =
        editor.mode === "create"
          ? "/api/data/user-templates"
          : `/api/data/user-templates/${encodeURIComponent(editor.id!)}`;
      const method = editor.mode === "create" ? "POST" : "PATCH";
      const payload =
        editor.mode === "create"
          ? {
              base_template_id: editor.baseTemplateId,
              name: editor.name.trim(),
              sections: editor.sections,
            }
          : {
              name: editor.name.trim(),
              sections: editor.sections,
            };
      const res = await fetch(url, {
        method,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setCustomError(
          json?.error === "template_limit_reached"
            ? t("customTemplateLimitReached")
            : t("saveError"),
        );
        return;
      }
      setEditor(null);
      toast.show({
        tone: "success",
        message: editor.mode === "create" ? t("customTemplateCreated") : t("customTemplateUpdated"),
      });
      await loadUserTemplates();
      templates.reload();
    } catch {
      setCustomError(t("saveError"));
    } finally {
      setSavingCustom(false);
    }
  }

  async function deleteCustomTemplate(ut: UserTemplateRecord) {
    try {
      const res = await fetch(`/api/data/user-templates/${encodeURIComponent(ut.id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error();
      setConfirmDelete(null);
      toast.show({ tone: "success", message: t("customTemplateDeleted") });
      await loadUserTemplates();
      templates.reload();
    } catch {
      setConfirmDelete(null);
      toast.show({ tone: "error", message: t("saveError") });
    }
  }

  async function setAsDefault(templateId: string) {
    try {
      await data.account.updateMe({ default_template_id: templateId });
      toast.show({ tone: "success", message: t("customTemplateDefaultSet") });
      me.reload();
    } catch {
      toast.show({ tone: "error", message: t("saveError") });
    }
  }

  const builtInTemplates = (templates.data ?? []).filter((tpl) => !isUserTemplateId(tpl.id));
  const defaultTemplateId = me.data?.default_template_id ?? "";
  const inputCls =
    "w-full rounded-control border border-line bg-bg px-3 py-2 text-small text-ink placeholder:text-ink-3 focus:border-sen focus:outline-none";

  return (
    <div className="flex flex-col gap-4">
      {isRemote ? (
        <div className="space-y-3" data-testid="user-templates-section">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-small font-semibold text-ink">{t("customTemplatesHeading")}</h3>
            <span className="text-caption text-ink-3">
              {userTemplates.length}/{MAX_USER_TEMPLATES}
            </span>
          </div>

          {editor ? (
            <div
              data-testid="user-template-editor"
              className="space-y-3 rounded-block border border-sen bg-surface p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-small font-semibold text-ink">
                  {editor.mode === "create"
                    ? t("customTemplateCreateTitle")
                    : t("customTemplateEditTitle")}
                </h4>
                <Button
                  variant="ghost"
                  icon={X}
                  iconOnly
                  aria-label={t("cancel")}
                  onClick={() => setEditor(null)}
                />
              </div>

              <label className="block space-y-1">
                <span className="text-caption text-ink-2">{t("customTemplateNameLabel")}</span>
                <input
                  type="text"
                  value={editor.name}
                  maxLength={MAX_TEMPLATE_NAME_LEN}
                  data-testid="user-template-name-input"
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  className={inputCls}
                />
              </label>

              <ul className="divide-y divide-line rounded-control border border-line bg-bg px-3">
                {editor.sections.map((sec, idx) => (
                  <li key={sec.id} className="flex flex-wrap items-center gap-2 py-2">
                    <input
                      type="text"
                      value={sec.title}
                      maxLength={MAX_SECTION_TITLE_LEN}
                      aria-label={t("customSectionTitleLabel")}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          sections: editor.sections.map((x) =>
                            x.id === sec.id ? { ...x, title: e.target.value } : x,
                          ),
                        })
                      }
                      className="min-w-0 flex-1 rounded-control border border-line bg-surface px-2.5 py-1.5 text-small text-ink"
                    />
                    <Button
                      variant="ghost"
                      icon={ArrowUp}
                      iconOnly
                      aria-label={t("moveUp", { title: sec.title })}
                      disabled={idx === 0}
                      onClick={() => moveEditorSection(idx, -1)}
                      className="size-10"
                    />
                    <Button
                      variant="ghost"
                      icon={ArrowDown}
                      iconOnly
                      aria-label={t("moveDown", { title: sec.title })}
                      disabled={idx === editor.sections.length - 1}
                      onClick={() => moveEditorSection(idx, 1)}
                      className="size-10"
                    />
                    <SwitchPrimitive.Root
                      checked={sec.enabled}
                      onCheckedChange={(v) =>
                        setEditor({
                          ...editor,
                          sections: editor.sections.map((x) =>
                            x.id === sec.id ? { ...x, enabled: v } : x,
                          ),
                        })
                      }
                      aria-label={t("sectionEnabled", { title: sec.title })}
                      className="relative inline-flex h-7 w-12 shrink-0 items-center rounded-pill bg-ink-3 transition-colors ease-noteim duration-(--t-quick) data-[state=checked]:bg-sen"
                    >
                      <SwitchPrimitive.Thumb className="block size-5 translate-x-1 rounded-pill bg-surface transition-transform ease-noteim duration-(--t-quick) data-[state=checked]:translate-x-6" />
                    </SwitchPrimitive.Root>
                    {sec.custom ? (
                      <Button
                        variant="ghost"
                        icon={Trash2}
                        iconOnly
                        aria-label={t("delete")}
                        onClick={() =>
                          setEditor({
                            ...editor,
                            sections: editor.sections.filter((x) => x.id !== sec.id),
                          })
                        }
                        className="size-10 text-tag-risk"
                      />
                    ) : null}
                  </li>
                ))}
              </ul>

              {editor.sections.filter((s) => s.custom).length < MAX_CUSTOM_SECTIONS ? (
                <div className="space-y-2 rounded-control border border-dashed border-line p-3">
                  <p className="text-caption font-medium text-ink-2">
                    {t("customSectionAddHeading", {
                      count: editor.sections.filter((s) => s.custom).length,
                      max: MAX_CUSTOM_SECTIONS,
                    })}
                  </p>
                  <input
                    type="text"
                    value={newSecTitle}
                    maxLength={MAX_SECTION_TITLE_LEN}
                    data-testid="custom-section-title-input"
                    placeholder={t("customSectionTitlePlaceholder")}
                    onChange={(e) => setNewSecTitle(e.target.value)}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={newSecHint}
                    maxLength={MAX_SECTION_HINT_LEN}
                    data-testid="custom-section-hint-input"
                    placeholder={t("customSectionHintPlaceholder")}
                    onChange={(e) => setNewSecHint(e.target.value)}
                    className={inputCls}
                  />
                  <Button
                    variant="secondary"
                    icon={Plus}
                    disabled={!newSecTitle.trim()}
                    data-testid="custom-section-add-btn"
                    onClick={addCustomSectionToEditor}
                  >
                    {t("customSectionAddBtn")}
                  </Button>
                </div>
              ) : null}

              {customError ? (
                <p className="text-caption text-tag-risk" data-testid="user-template-error">
                  {customError}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  icon={Check}
                  disabled={savingCustom || !editor.name.trim() || !editor.sections.some((s) => s.enabled)}
                  data-testid="user-template-save-btn"
                  onClick={() => void saveEditor()}
                >
                  {t("save")}
                </Button>
                <Button variant="ghost" onClick={() => setEditor(null)}>
                  {t("cancel")}
                </Button>
              </div>
            </div>
          ) : null}

          {userTemplates.length === 0 ? (
            <p className="rounded-block border border-dashed border-line p-4 text-small text-ink-2">
              {t("customTemplatesEmpty")}
            </p>
          ) : (
            <ul className="space-y-2">
              {userTemplates.map((ut) => {
                const isDefault = defaultTemplateId === ut.template_id;
                return (
                  <li
                    key={ut.id}
                    data-testid="user-template-card"
                    data-template-id={ut.template_id}
                    className="rounded-block border border-line bg-surface p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-body font-semibold text-ink">{ut.name}</span>
                          {isDefault ? (
                            <span className="rounded-control bg-surface-2 px-2 py-0.5 text-caption font-medium text-sen">
                              {t("customTemplateDefaultBadge")}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-caption text-ink-3">
                          {t("sectionsCount", {
                            count: ut.sections.filter((s) => s.enabled).length,
                            total: ut.sections.length,
                          })}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!isDefault ? (
                          <Button
                            variant="secondary"
                            icon={Star}
                            data-testid="user-template-default-btn"
                            onClick={() => void setAsDefault(ut.template_id)}
                          >
                            {t("customTemplateSetDefault")}
                          </Button>
                        ) : null}
                        <Button
                          variant="ghost"
                          icon={Pencil}
                          data-testid="user-template-edit-btn"
                          onClick={() => openEditEditor(ut)}
                        >
                          {t("edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          icon={Trash2}
                          data-testid="user-template-delete-btn"
                          onClick={() => setConfirmDelete(ut)}
                          className="text-tag-risk"
                        >
                          {t("delete")}
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        {builtInTemplates.map((tpl) => {
          const open = openId === tpl.id;
          return (
            <section key={tpl.id} className="rounded-block border border-line bg-surface">
              <div className="flex items-center gap-2 px-4 py-2">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? null : tpl.id)}
                  className="flex min-h-12 min-w-0 flex-1 items-center text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-semibold text-ink">
                      {templateName(tpl, locale)}
                    </span>
                    <span className="block text-caption text-ink-3">
                      {t("sectionsCount", {
                        count: tpl.sections.filter((s) => s.enabled).length,
                        total: tpl.sections.length,
                      })}
                    </span>
                  </span>
                </button>
                {isRemote ? (
                  <Button
                    variant="secondary"
                    icon={Copy}
                    disabled={userTemplates.length >= MAX_USER_TEMPLATES}
                    data-testid="clone-template-btn"
                    data-base-template-id={tpl.id}
                    onClick={() => openCloneEditor(tpl)}
                  >
                    {t("customTemplateCloneBtn")}
                  </Button>
                ) : null}
              </div>
              {open ? (
                <ul className="border-t border-line px-4 py-2">
                  {tpl.sections.map((s, i) => (
                    <li
                      key={s.id}
                      className="flex items-center gap-2 border-b border-line py-1 last:border-b-0"
                    >
                      <span className="min-w-0 flex-1 text-small text-ink">
                        {sectionTitle(s, locale)}
                      </span>
                      <Button
                        variant="ghost"
                        icon={ArrowUp}
                        iconOnly
                        aria-label={t("moveUp", { title: sectionTitle(s, locale) })}
                        disabled={i === 0}
                        onClick={() => move(tpl, i, -1)}
                        className="size-11"
                      />
                      <Button
                        variant="ghost"
                        icon={ArrowDown}
                        iconOnly
                        aria-label={t("moveDown", { title: sectionTitle(s, locale) })}
                        disabled={i === tpl.sections.length - 1}
                        onClick={() => move(tpl, i, 1)}
                        className="size-11"
                      />
                      <SwitchPrimitive.Root
                        checked={s.enabled}
                        onCheckedChange={(v) =>
                          void saveSections(
                            tpl,
                            tpl.sections.map((x) => (x.id === s.id ? { ...x, enabled: v } : x)),
                          )
                        }
                        aria-label={t("sectionEnabled", { title: sectionTitle(s, locale) })}
                        className="relative inline-flex h-7 w-12 shrink-0 items-center rounded-pill bg-ink-3 transition-colors ease-noteim duration-(--t-quick) after:absolute after:-inset-2.5 after:content-[''] data-[state=checked]:bg-sen"
                      >
                        <SwitchPrimitive.Thumb className="block size-5 translate-x-1 rounded-pill bg-surface transition-transform ease-noteim duration-(--t-quick) data-[state=checked]:translate-x-6" />
                      </SwitchPrimitive.Root>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          );
        })}
      </div>

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        title={t("customTemplateDeleteTitle")}
        cancelLabel={t("cancel")}
        confirmLabel={t("delete")}
        confirmVariant="danger"
        onConfirm={() => {
          if (confirmDelete) void deleteCustomTemplate(confirmDelete);
        }}
      >
        <p>{t("customTemplateDeleteBody", { name: confirmDelete?.name ?? "" })}</p>
      </ConfirmDialog>
    </div>
  );
}
