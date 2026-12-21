import { useCallback, useEffect, useState } from 'react';
import {
  Upload,
  Search,
  Download,
  Trash2,
  Eye,
  FileText,
  Image as ImageIcon,
  Archive,
  FolderOpen,
  X,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { useI18n } from '../context/I18nContext';
import type { Attachment } from '../types';

const FILTER_IDS = ['all', 'tasks', 'projects', 'documents', 'images', 'archives'] as const;

export function FileCenterPage() {
  const { t, formatDate, formatNumber, formatBytes, translateError } = useI18n();
  const [files, setFiles] = useState<Attachment[]>([]);
  const [filter, setFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ file: Attachment; url?: string; text?: string } | null>(null);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filter !== 'all') qs.set('filter', filter);
      if (query.trim()) qs.set('q', query.trim());
      const data = await apiFetch<{ files: Attachment[] }>(`/api/files?${qs.toString()}`);
      setFiles(data.files);
    } catch (err) {
      setError(translateError(err));
    } finally {
      setLoading(false);
    }
  }, [filter, query, translateError]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  const uploadBatch = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const f of arr) {
        const fd = new FormData();
        fd.append('file', f);
        await apiFetch('/api/uploads', { method: 'POST', body: fd, isFormData: true });
      }
      await loadFiles();
    } catch (err) {
      setError(translateError(err));
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (file: Attachment) => {
    const token = getAuthToken();
    const res = await fetch(`/api/uploads/${file.id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    });
    if (!res.ok) {
      setError(t('reports.downloadFailed'));
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.original_name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handlePreview = async (file: Attachment) => {
    setError(null);
    const token = getAuthToken();
    const res = await fetch(`/api/uploads/${file.id}/download?inline=1`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    });
    if (!res.ok) {
      setError(t('files.previewUnavailable'));
      return;
    }
    if (file.mime_type.startsWith('image/') && !file.mime_type.includes('svg')) {
      const blob = await res.blob();
      setPreview({ file, url: URL.createObjectURL(blob) });
    } else if (
      file.mime_type.startsWith('text/') ||
      /\.(md|txt|json|csv|ts|tsx|js|jsx|py|sql|css|html|yaml|yml)$/i.test(file.original_name)
    ) {
      const text = await res.text();
      setPreview({ file, text: text.slice(0, 12000) });
    } else {
      await handleDownload(file);
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/uploads/${id}`, { method: 'DELETE' });
    setFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const totalBytes = files.reduce((sum, f) => sum + (f.size_bytes || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{t('files.title')}</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t('files.subtitle')}</p>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {t('files.summaryCount', { count: formatNumber(files.length), size: formatBytes(totalBytes) })}
        </div>
      </div>

      {/* Drag & Drop Upload Zone */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void uploadBatch(e.dataTransfer.files);
        }}
        className={`glass-panel flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer transition-colors ${
          dragging ? 'border-cyan-400 bg-cyan-500/10' : 'border-slate-300 dark:border-white/15 hover:border-violet-400/60'
        }`}
      >
        <Upload className="h-7 w-7 text-cyan-500 dark:text-cyan-300 mb-2" />
        <p className="text-sm font-semibold text-white">
          {uploading ? t('common.uploading') : t('files.dropTitle')}
        </p>
        <p className="mt-1 text-xs text-slate-400">{t('files.dropSubtitle')}</p>
        <input
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void uploadBatch(e.target.files);
            e.target.value = '';
          }}
        />
      </label>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTER_IDS.map((fid) => (
            <button
              key={fid}
              type="button"
              onClick={() => setFilter(fid)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                filter === fid
                  ? 'accent-btn text-white'
                  : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              {t(`files.filter_${fid}`)}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="h-4 w-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('files.searchPlaceholder')}
            className="w-full rounded-lg border border-white/10 bg-white/[0.04] ps-9 pe-3 py-2 text-xs text-white focus-ring"
          />
        </div>
      </div>

      {/* Files Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-400">{t('files.loadingFiles')}</div>
        ) : files.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <FolderOpen className="h-8 w-8 text-slate-500 mx-auto" />
            <p className="text-sm text-slate-300 font-medium">{t('files.empty')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                  <th className="px-4 py-3 text-start font-medium">{t('files.colFile')}</th>
                  <th className="px-4 py-3 text-start font-medium">{t('files.colLinkedTo')}</th>
                  <th className="px-4 py-3 text-start font-medium">{t('files.colSize')}</th>
                  <th className="px-4 py-3 text-start font-medium">{t('files.colUploaded')}</th>
                  <th className="px-4 py-3 text-end font-medium">{t('files.colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {files.map((f) => {
                  const Icon = f.mime_type.startsWith('image/')
                    ? ImageIcon
                    : f.mime_type.includes('zip')
                    ? Archive
                    : FileText;
                  const canInline =
                    (f.mime_type.startsWith('image/') && !f.mime_type.includes('svg')) ||
                    f.mime_type.startsWith('text/') ||
                    /\.(md|txt|json|csv|ts|tsx|js|jsx|py|sql|css|html|yaml|yml)$/i.test(f.original_name);
                  return (
                    <tr key={f.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 text-cyan-400 shrink-0" />
                          <span className="font-medium text-white truncate max-w-[260px]">{f.original_name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">
                        {f.project_name || f.task_title || f.report_title || t('app.general')}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono tabular-nums text-slate-400">
                        {formatBytes(f.size_bytes)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400 tabular-nums">
                        {formatDate(f.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {canInline && (
                            <button
                              type="button"
                              onClick={() => void handlePreview(f)}
                              title={t('common.preview')}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-white/[0.06] cursor-pointer"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDownload(f)}
                            title={t('common.download')}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                          >
                            <Download className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(f.id)}
                            title={t('common.delete')}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Safe Preview Modal */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="surface-solid w-full max-w-3xl max-h-[85vh] rounded-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.08]">
              <h2 className="text-sm font-semibold text-white truncate">{preview.file.original_name}</h2>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setPreview(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 overflow-auto flex-1">
              {preview.url ? (
                <img src={preview.url} alt={preview.file.original_name} className="max-h-[65vh] mx-auto rounded-xl" />
              ) : (
                <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap break-words" dir="ltr">
                  {preview.text}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
