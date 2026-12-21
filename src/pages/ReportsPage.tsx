import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileUp, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import type { Attachment, Task, TaskReport, User } from '../types';

export function ReportsPage() {
  const { updateLocalUser } = useAuth();
  const { t, formatDate, formatNumber, formatMinutes, formatBytes, translateError } = useI18n();
  const [reports, setReports] = useState<TaskReport[]>([]);
  const [unlinked, setUnlinked] = useState<Attachment[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState('');
  const [taskId, setTaskId] = useState('');
  const [summary, setSummary] = useState('');
  const [blockers, setBlockers] = useState('');
  const [challenges, setChallenges] = useState('');
  const [remainingWork, setRemainingWork] = useState('');
  const [lessonsLearned, setLessonsLearned] = useState('');
  const [personalNotes, setPersonalNotes] = useState('');
  const [outcome, setOutcome] = useState<TaskReport['outcome']>('completed');
  const [timeSpent, setTimeSpent] = useState(45);

  const load = useCallback(async () => {
    try {
      const [rRes, tRes] = await Promise.all([
        apiFetch<{ reports: TaskReport[]; unlinkedAttachments: Attachment[] }>('/api/reports'),
        apiFetch<{ tasks: Task[] }>('/api/tasks'),
      ]);
      setReports(rRes.reports);
      setUnlinked(rRes.unlinkedAttachments);
      setTasks(tRes.tasks);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ report: TaskReport; user?: User }>('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          title,
          task_id: taskId || null,
          summary,
          blockers,
          challenges,
          remaining_work: remainingWork,
          lessons_learned: lessonsLearned,
          personal_notes: personalNotes,
          outcome,
          time_spent_minutes: Number(timeSpent) || 0,
        }),
      });
      if (res.user) updateLocalUser(res.user);
      setModalOpen(false);
      setTitle('');
      setSummary('');
      setBlockers('');
      setChallenges('');
      setRemainingWork('');
      setLessonsLearned('');
      setPersonalNotes('');
      setNotice(t('reports.reportSaved'));
      await load();
    } catch (err) {
      setError(translateError(err));
    }
  };

  const handleUploadMany = async (files: FileList | File[], reportId?: string) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setError(null);
    setUploadingFor(reportId || 'global');
    let uploadedCount = 0;
    try {
      for (const file of list) {
        const fd = new FormData();
        fd.append('file', file);
        if (reportId) fd.append('report_id', reportId);
        await apiFetch('/api/uploads', {
          method: 'POST',
          body: fd,
          isFormData: true,
        });
        uploadedCount += 1;
      }
      setNotice(
        uploadedCount === 1
          ? t('reports.uploadedSingle', { name: list[0].name })
          : t('reports.uploadedMany', { count: formatNumber(uploadedCount) }),
      );
      await load();
    } catch (err) {
      setError(translateError(err));
      if (uploadedCount > 0) await load();
    } finally {
      setUploadingFor(null);
    }
  };

  const handleDownload = async (att: Attachment) => {
    const token = getAuthToken();
    const res = await fetch(`/api/uploads/${att.id}/download`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setError(t('reports.downloadFailed'));
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = att.original_name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDeleteAttachment = async (id: string) => {
    await apiFetch(`/api/uploads/${id}`, { method: 'DELETE' });
    await load();
  };

  const handleDeleteReport = async (id: string) => {
    await apiFetch(`/api/reports/${id}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('reports.title')}</h1>
          <p className="text-sm text-slate-400">{t('reports.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void handleUploadMany(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingFor === 'global'}
            className="focus-ring inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/[0.08] whitespace-nowrap cursor-pointer"
          >
            <FileUp className="h-4 w-4" />
            <span>{uploadingFor === 'global' ? t('common.uploading') : t('reports.uploadFiles')}</span>
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="focus-ring accent-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>{t('reports.newReport')}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-cyan-400/25 bg-cyan-400/10 px-4 py-2.5 text-xs text-cyan-200">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label={t('common.dismiss')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Drag & Drop Multi-File Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files?.length) {
            void handleUploadMany(e.dataTransfer.files);
          }
        }}
        onClick={() => fileInputRef.current?.click()}
        className={`cursor-pointer rounded-2xl border-2 border-dashed p-5 text-center transition-colors ${
          dragActive
            ? 'border-cyan-400 bg-cyan-400/10'
            : 'border-white/[0.12] bg-white/[0.02] hover:border-white/[0.25]'
        }`}
      >
        <p className="text-xs text-slate-300">
          <FileUp className="inline h-4 w-4 me-1.5 text-cyan-300" />
          {uploadingFor === 'global' ? t('common.uploading') : t('reports.dropPrompt')}
        </p>
      </div>

      {loading ? (
        <div className="h-56 rounded-2xl bg-white/[0.04] animate-pulse" />
      ) : (
        <div className="space-y-6">
          {/* Report Cards */}
          <div className="space-y-4">
            {reports.length === 0 ? (
              <div className="glass-panel rounded-2xl p-10 text-center space-y-2">
                <p className="text-base font-medium text-white">{t('reports.emptyTitle')}</p>
                <p className="text-sm text-slate-400">{t('reports.emptySubtitle')}</p>
              </div>
            ) : (
              reports.map((report) => (
                <article key={report.id} className="glass-panel rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-xs text-slate-400">
                        {t(`outcomes.${report.outcome}`)}
                        {report.task_title ? ` · ${report.task_title}` : ''}
                        {report.time_spent_minutes ? ` · ${formatMinutes(report.time_spent_minutes)}` : ''}
                        {` · ${formatDate(report.created_at)}`}
                      </p>
                      <h2 className="text-lg font-semibold text-white">{report.title}</h2>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-xs text-slate-200 hover:bg-white/[0.08]">
                        <Paperclip className="h-3.5 w-3.5" />
                        <span>{uploadingFor === report.id ? t('common.uploading') : t('reports.attach')}</span>
                        <input
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files?.length) void handleUploadMany(e.target.files, report.id);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleDeleteReport(report.id)}
                        aria-label={t('common.delete')}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">{report.summary}</p>
                  <div className="grid sm:grid-cols-2 gap-2 text-xs">
                    {report.blockers && (
                      <p className="text-amber-200/90">
                        <strong className="font-semibold">{t('reports.blockersLabel')}</strong> {report.blockers}
                      </p>
                    )}
                    {report.challenges && (
                      <p className="text-rose-200/90">
                        <strong className="font-semibold">{t('reports.challengesLabel')}</strong> {report.challenges}
                      </p>
                    )}
                    {report.remaining_work && (
                      <p className="text-slate-300">
                        <strong className="font-semibold">{t('reports.remainingLabel')}</strong> {report.remaining_work}
                      </p>
                    )}
                    {report.lessons_learned && (
                      <p className="text-cyan-200/90">
                        <strong className="font-semibold">{t('reports.lessonsLabel')}</strong> {report.lessons_learned}
                      </p>
                    )}
                    {report.personal_notes && (
                      <p className="sm:col-span-2 text-slate-400">
                        <strong className="font-semibold text-slate-300">{t('reports.personalNotes')}</strong>{' '}
                        {report.personal_notes}
                      </p>
                    )}
                  </div>

                  {report.attachments.length > 0 && (
                    <div className="pt-3 border-t border-white/[0.06] space-y-2">
                      {report.attachments.map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 truncate text-slate-200">
                            {att.original_name}{' '}
                            <span className="text-slate-500 font-mono tabular-nums">
                              · {formatBytes(att.size_bytes)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleDownload(att)}
                              className="p-1 text-cyan-300 hover:bg-cyan-400/15 rounded cursor-pointer"
                              aria-label={t('common.download')}
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteAttachment(att.id)}
                              className="p-1 text-slate-400 hover:text-rose-300 rounded cursor-pointer"
                              aria-label={t('common.delete')}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))
            )}
          </div>

          {/* Standalone Uploaded Files */}
          {unlinked.length > 0 && (
            <section className="glass-panel rounded-2xl p-6 space-y-3">
              <h2 className="text-base font-semibold text-white">{t('reports.uploadedFiles')}</h2>
              <div className="divide-y divide-white/[0.06]">
                {unlinked.map((att) => (
                  <div key={att.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0 truncate">
                      <span className="text-slate-100">{att.original_name}</span>
                      <span className="ms-2 text-xs text-slate-500 font-mono tabular-nums">
                        {formatBytes(att.size_bytes)} · {formatDate(att.created_at)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleDownload(att)}
                        className="p-1.5 rounded-lg text-cyan-300 hover:bg-cyan-400/15 cursor-pointer"
                        aria-label={t('common.download')}
                      >
                        <Download className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAttachment(att.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 cursor-pointer"
                        aria-label={t('common.delete')}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="surface-solid w-full max-w-lg rounded-2xl p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">{t('reports.modalTitle')}</h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label={t('common.close')} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateReport} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('reports.reportTitle')}</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('reports.linkedTask')}</label>
                  <select
                    value={taskId}
                    onChange={(e) => setTaskId(e.target.value)}
                    className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    <option value="">{t('app.general')}</option>
                    {tasks.map((tk) => (
                      <option key={tk.id} value={tk.id}>
                        {tk.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('reports.outcome')}</label>
                  <select
                    value={outcome}
                    onChange={(e) => setOutcome(e.target.value as TaskReport['outcome'])}
                    className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    <option value="completed">{t('outcomes.completed')}</option>
                    <option value="partial">{t('outcomes.partial')}</option>
                    <option value="review">{t('outcomes.review')}</option>
                    <option value="blocked">{t('outcomes.blocked')}</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('reports.summary')}</label>
                <textarea
                  rows={4}
                  required
                  minLength={5}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder={t('reports.summaryPlaceholder')}
                  className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('reports.blockersLabel')}</label>
                  <input
                    type="text"
                    value={blockers}
                    onChange={(e) => setBlockers(e.target.value)}
                    placeholder={t('reports.blockersPlaceholder')}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2 text-sm text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('reports.minutesSpent')}</label>
                  <input
                    type="number"
                    min={0}
                    value={timeSpent}
                    onChange={(e) => setTimeSpent(Number(e.target.value))}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('reports.challengesLabel')}</label>
                  <input
                    type="text"
                    value={challenges}
                    onChange={(e) => setChallenges(e.target.value)}
                    placeholder={t('reports.challengesPlaceholder')}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('reports.remainingLabel')}</label>
                  <input
                    type="text"
                    value={remainingWork}
                    onChange={(e) => setRemainingWork(e.target.value)}
                    placeholder={t('reports.remainingPlaceholder')}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('reports.lessonsLabel')}</label>
                  <input
                    type="text"
                    value={lessonsLearned}
                    onChange={(e) => setLessonsLearned(e.target.value)}
                    placeholder={t('reports.lessonsPlaceholder')}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('reports.personalNotesLabel')}</label>
                  <input
                    type="text"
                    value={personalNotes}
                    onChange={(e) => setPersonalNotes(e.target.value)}
                    placeholder={t('reports.personalNotesPlaceholder')}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl px-4 py-2 text-sm text-slate-300 hover:bg-white/[0.06] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button type="submit" className="accent-btn rounded-xl px-5 py-2 text-sm font-semibold text-white cursor-pointer">
                  {t('reports.submitReport')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
