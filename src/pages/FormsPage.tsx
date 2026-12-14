import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  CheckSquare,
  ClipboardList,
  Download,
  Eraser,
  Eye,
  GripVertical,
  MapPin,
  PenTool,
  Plus,
  Save,
  Star,
  Trash2,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { GlassModal } from '../components/GlassUI';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  FormFieldDefinition,
  FormFieldType,
  FormSubmissionDoc,
  FormTemplateDoc,
  Role,
} from '../../server/types';

interface FormWithCount extends FormTemplateDoc {
  submissionsCount: number;
}

interface EnrichedSubmission extends FormSubmissionDoc {
  employeeName: string;
  employeeCode: string;
}

type FormViewTab = 'builder' | 'preview' | 'submissions';

const FIELD_TYPES: Array<{ type: FormFieldType; label: string }> = [
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'date', label: 'Date' },
  { type: 'dropdown', label: 'Dropdown' },
  { type: 'radio', label: 'Radio' },
  { type: 'checkbox', label: 'Checkbox' },
  { type: 'photo', label: 'Photo' },
  { type: 'signature', label: 'Signature' },
  { type: 'location', label: 'Location' },
  { type: 'rating', label: 'Rating (1–5)' },
];

const ALL_ROLES: Role[] = ['employee', 'manager', 'admin', 'super_admin'];

function SignaturePadPreview({ label }: { label: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [signed, setSigned] = useState(false);

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    const { x, y } = getCoords(e);
    ctx.strokeStyle = '#6366f1';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setSigned(true);
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    setSigned(false);
  };

  return (
    <div className="space-y-2">
      <div className="relative rounded-2xl overflow-hidden border border-dashed border-indigo-400/50 bg-white/75 dark:bg-slate-950/60">
        <canvas
          ref={canvasRef}
          width={420}
          height={130}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          aria-label={`Signature canvas for ${label}`}
          className="w-full h-[130px] touch-none cursor-crosshair block"
        />
        {!signed && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
            Sign here with mouse or touch
          </div>
        )}
      </div>
      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
        <span className="flex items-center gap-1">
          <PenTool className="w-3 h-3" />
          Exports PNG signature payload
        </span>
        <button
          type="button"
          onClick={clearCanvas}
          className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-300 font-semibold hover:underline cursor-pointer"
        >
          <Eraser className="w-3 h-3" />
          Clear
        </button>
      </div>
    </div>
  );
}

export function FormsPage() {
  const { can } = useAuth();
  const { pushToast } = useToast();

  const [forms, setForms] = useState<FormWithCount[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<FormViewTab>('builder');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Builder draft state
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftStatus, setDraftStatus] = useState<'active' | 'draft' | 'archived'>('active');
  const [draftRoles, setDraftRoles] = useState<Role[]>(['employee', 'manager']);
  const [draftFields, setDraftFields] = useState<FormFieldDefinition[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  // Preview interactive ratings
  const [previewRatings, setPreviewRatings] = useState<Record<string, number>>({});

  // Submissions state
  const [submissions, setSubmissions] = useState<EnrichedSubmission[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<{ title: string; url: string } | null>(null);

  const canCreate = can('forms', 'create');
  const canEdit = can('forms', 'edit');
  const canDelete = can('forms', 'delete');

  const hydrateDraft = useCallback((f: FormWithCount) => {
    setDraftId(f._id);
    setDraftName(f.name);
    setDraftDesc(f.description || '');
    setDraftStatus(f.status);
    setDraftRoles(f.assignedRoles || ['employee', 'manager']);
    setDraftFields(f.fields.map((fld) => ({ ...fld, options: fld.options ? [...fld.options] : undefined })));
  }, []);

  const loadForms = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ data: FormWithCount[] }>('/api/forms');
      setForms(res.data);
      if (res.data.length > 0) {
        const current = res.data.find((f) => f._id === selectedId) ?? res.data[0];
        setSelectedId(current._id);
        hydrateDraft(current);
      }
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to load forms', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedId, hydrateDraft, pushToast]);

  useEffect(() => {
    loadForms();
  }, [loadForms]);

  const loadSubmissions = useCallback(
    async (formId: string) => {
      setLoadingSubs(true);
      try {
        const res = await apiRequest<{ form: FormTemplateDoc; data: EnrichedSubmission[] }>(
          `/api/forms/${formId}/submissions`
        );
        setSubmissions(res.data);
      } catch (err) {
        pushToast(err instanceof ApiError ? err.message : 'Failed to load submissions', 'error');
      } finally {
        setLoadingSubs(false);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    if (tab === 'submissions' && draftId) {
      loadSubmissions(draftId);
    }
  }, [tab, draftId, loadSubmissions]);

  const startNewTemplate = () => {
    setSelectedId(null);
    setDraftId(null);
    setDraftName('New Field Form');
    setDraftDesc('');
    setDraftStatus('active');
    setDraftRoles(['employee', 'manager']);
    setDraftFields([
      {
        id: `field_${Date.now()}`,
        type: 'text',
        label: 'Summary Notes',
        placeholder: 'Enter details...',
        required: true,
      },
    ]);
    setTab('builder');
  };

  const addField = (type: FormFieldType) => {
    const needsOptions = type === 'dropdown' || type === 'radio' || type === 'checkbox';
    const next: FormFieldDefinition = {
      id: `f_${type}_${Date.now().toString(36).slice(-4)}`,
      type,
      label: `${FIELD_TYPES.find((t) => t.type === type)?.label || type} Field`,
      placeholder: type === 'text' || type === 'number' ? 'Enter value...' : undefined,
      required: false,
      options: needsOptions ? ['Option 1', 'Option 2'] : undefined,
    };
    setDraftFields((prev) => [...prev, next]);
  };

  const updateField = (idx: number, patch: Partial<FormFieldDefinition>) => {
    setDraftFields((prev) => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const removeField = (idx: number) => {
    setDraftFields((prev) => prev.filter((_, i) => i !== idx));
  };

  const moveField = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= draftFields.length || fromIdx === toIdx) return;
    setDraftFields((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, item);
      return copy;
    });
  };

  const toggleRole = (role: Role) => {
    setDraftRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  };

  const handleSaveTemplate = async () => {
    if (!draftName.trim() || draftFields.length === 0) {
      pushToast('Form name and at least one field are required.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: draftName.trim(),
        description: draftDesc.trim(),
        status: draftStatus,
        assignedRoles: draftRoles.length > 0 ? draftRoles : ['employee'],
        fields: draftFields.map((f) => ({
          id: f.id,
          type: f.type,
          label: f.label.trim() || 'Untitled Field',
          placeholder: f.placeholder,
          required: f.required,
          options:
            f.type === 'dropdown' || f.type === 'radio' || f.type === 'checkbox'
              ? (f.options ?? ['Option 1']).map((o) => o.trim()).filter(Boolean)
              : undefined,
        })),
      };

      if (draftId) {
        const res = await apiRequest<{ form: FormTemplateDoc }>(`/api/forms/${draftId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setSelectedId(res.form._id);
        pushToast('Form template saved', 'success');
      } else {
        const res = await apiRequest<{ form: FormTemplateDoc }>('/api/forms', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSelectedId(res.form._id);
        setDraftId(res.form._id);
        pushToast('Form template created', 'success');
      }
      await loadForms();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Could not save form', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await apiRequest(`/api/forms/${id}`, { method: 'DELETE' });
      pushToast('Form template deleted', 'info');
      setSelectedId(null);
      setDraftId(null);
      await loadForms();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  };

  const handleExportSubmissions = async () => {
    if (!draftId) return;
    try {
      const csv = await apiRequest<string>(`/api/forms/${draftId}/submissions/export.csv`);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fieldtrack-form-${draftId}-submissions.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      pushToast('Submissions CSV exported', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'CSV export failed', 'error');
    }
  };

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Form Builder
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            Design mobile field forms with photos, signatures, GPS stamps, and ratings; review &amp; export submissions
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'builder', label: 'Builder' },
              { id: 'preview', label: 'Employee Preview' },
              { id: 'submissions', label: 'Submissions' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-full px-5 py-2.5 text-sm font-bold transition-all min-h-[42px] cursor-pointer whitespace-nowrap ${
                tab === t.id ? 'nav-pill-active' : 'btn-secondary-glass'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Template Directory */}
        <aside className="lg:col-span-3 glass-panel rounded-[26px] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Templates</h2>
            {canCreate && (
              <button
                type="button"
                onClick={startNewTemplate}
                className="btn-primary-glass rounded-full px-3 py-1.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New
              </button>
            )}
          </div>

          <div className="space-y-2">
            {loading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-16 rounded-2xl glass-skeleton" />
              ))
            ) : forms.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                No form templates yet.
              </div>
            ) : (
              forms.map((f) => {
                const active = draftId === f._id;
                return (
                  <button
                    key={f._id}
                    type="button"
                    onClick={() => {
                      setSelectedId(f._id);
                      hydrateDraft(f);
                    }}
                    className={`w-full text-left rounded-2xl p-3.5 border transition-all cursor-pointer ${
                      active
                        ? 'bg-indigo-500/18 border-indigo-400/60 shadow-sm'
                        : 'bg-white/45 dark:bg-white/5 border-slate-900/8 dark:border-white/10 hover:border-indigo-400/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                        {f.name}
                      </span>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        {f.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
                      <span>{f.fields.length} fields</span>
                      <span className="font-mono-tabular font-semibold">
                        {f.submissionsCount} responses
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Workspace */}
        <section className="lg:col-span-9 space-y-4">
          {/* BUILDER TAB */}
          {tab === 'builder' && (
            <div className="glass-panel rounded-[26px] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-5 h-5 text-indigo-500" />
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    {draftId ? 'Edit Form Template' : 'Create Form Template'}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  {draftId && canDelete && (
                    <button
                      type="button"
                      onClick={() => handleDeleteTemplate(draftId)}
                      className="btn-secondary-glass hover:text-rose-500 rounded-full px-4 py-2 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}
                  {(canCreate || canEdit) && (
                    <button
                      type="button"
                      onClick={handleSaveTemplate}
                      disabled={saving}
                      className="btn-primary-glass rounded-full px-5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                    >
                      <Save className="w-4 h-4" />
                      <span>{saving ? 'Saving...' : 'Save Template'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Metadata */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold mb-1.5">Form Name *</label>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="Visit Feedback"
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Status</label>
                  <select
                    value={draftStatus}
                    onChange={(e) =>
                      setDraftStatus(e.target.value as 'active' | 'draft' | 'archived')
                    }
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  >
                    <option value="active">Active (Visible on Mobile)</option>
                    <option value="draft">Draft</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold mb-1.5">Description</label>
                  <input
                    type="text"
                    value={draftDesc}
                    onChange={(e) => setDraftDesc(e.target.value)}
                    placeholder="Instructions for field agents..."
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Assigned Roles</label>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {ALL_ROLES.map((r) => (
                      <label
                        key={r}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer capitalize ${
                          draftRoles.includes(r)
                            ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-700 dark:text-indigo-200'
                            : 'bg-white/40 dark:bg-white/5 border-slate-900/10 dark:border-white/10 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={draftRoles.includes(r)}
                          onChange={() => toggleRole(r)}
                        />
                        {r.replace('_', ' ')}
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* Field Palette */}
              <div className="rounded-2xl p-4 bg-white/40 dark:bg-white/5 border border-slate-900/8 dark:border-white/10 space-y-2.5">
                <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  Add Field (10 Field Types Supported)
                </div>
                <div className="flex flex-wrap gap-2">
                  {FIELD_TYPES.map((ft) => (
                    <button
                      key={ft.type}
                      type="button"
                      onClick={() => addField(ft.type)}
                      className="btn-secondary-glass rounded-full px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-indigo-500" />
                      {ft.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Drag-and-Drop Field List */}
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Fields ({draftFields.length}) — drag grip or use arrows to reorder
                </div>
                {draftFields.map((f, idx) => {
                  const hasOptions =
                    f.type === 'dropdown' || f.type === 'radio' || f.type === 'checkbox';
                  return (
                    <div
                      key={f.id}
                      draggable
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIndex !== null && dragIndex !== idx) {
                          moveField(dragIndex, idx);
                        }
                        setDragIndex(null);
                      }}
                      className="rounded-2xl p-4 bg-white/55 dark:bg-white/6 border border-slate-900/10 dark:border-white/12 space-y-3"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          title="Drag to reorder"
                          className="cursor-grab text-slate-400 hover:text-indigo-500"
                        >
                          <GripVertical className="w-4 h-4" />
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                          {f.type}
                        </span>
                        <input
                          type="text"
                          value={f.label}
                          onChange={(e) => updateField(idx, { label: e.target.value })}
                          aria-label={`Field ${idx + 1} label`}
                          className="glass-input flex-1 min-w-[180px] rounded-xl px-3 py-1.5 text-sm font-semibold"
                        />
                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={f.required}
                            onChange={(e) => updateField(idx, { required: e.target.checked })}
                            className="accent-indigo-500"
                          />
                          Required
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveField(idx, idx - 1)}
                            aria-label="Move field up"
                            className="p-1.5 rounded-lg btn-secondary-glass disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === draftFields.length - 1}
                            onClick={() => moveField(idx, idx + 1)}
                            aria-label="Move field down"
                            className="p-1.5 rounded-lg btn-secondary-glass disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeField(idx)}
                            aria-label={`Remove field ${f.label}`}
                            className="p-1.5 rounded-lg btn-secondary-glass hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {hasOptions && (
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                            Options (comma-separated)
                          </label>
                          <input
                            type="text"
                            value={(f.options ?? []).join(', ')}
                            onChange={(e) =>
                              updateField(idx, {
                                options: e.target.value.split(',').map((s) => s.trimStart()),
                              })
                            }
                            className="glass-input w-full rounded-xl px-3 py-1.5 text-xs"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* LIVE EMPLOYEE PREVIEW TAB */}
          {tab === 'preview' && (
            <div className="glass-panel rounded-[26px] p-6 max-w-xl mx-auto space-y-5">
              <div className="flex items-center justify-between border-b border-slate-900/10 dark:border-white/12 pb-4">
                <div>
                  <div className="text-[11px] font-bold uppercase text-indigo-600 dark:text-indigo-300 flex items-center gap-1">
                    <Eye className="w-3.5 h-3.5" />
                    Mobile Employee Preview
                  </div>
                  <h2 className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">
                    {draftName || 'Untitled Form'}
                  </h2>
                  {draftDesc && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{draftDesc}</p>
                  )}
                </div>
              </div>

              <div className="space-y-4">
                {draftFields.map((f) => (
                  <div key={f.id} className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                      {f.label}
                      {f.required && <span className="text-rose-500 ml-1">*</span>}
                    </label>

                    {f.type === 'text' && (
                      <input
                        type="text"
                        placeholder={f.placeholder || 'Type response...'}
                        className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                      />
                    )}
                    {f.type === 'number' && (
                      <input
                        type="number"
                        placeholder={f.placeholder || '0'}
                        className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                      />
                    )}
                    {f.type === 'date' && (
                      <input
                        type="date"
                        className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                      />
                    )}
                    {f.type === 'dropdown' && (
                      <select className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm">
                        <option value="">Select an option...</option>
                        {(f.options ?? []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    )}
                    {f.type === 'radio' && (
                      <div className="flex flex-wrap gap-3">
                        {(f.options ?? []).map((opt) => (
                          <label key={opt} className="inline-flex items-center gap-1.5 text-xs font-medium">
                            <input type="radio" name={`preview_${f.id}`} className="accent-indigo-500" />
                            {opt}
                          </label>
                        ))}
                      </div>
                    )}
                    {f.type === 'checkbox' && (
                      <div className="flex flex-wrap gap-3">
                        {(f.options ?? []).map((opt) => (
                          <label key={opt} className="inline-flex items-center gap-1.5 text-xs font-medium">
                            <CheckSquare className="w-3.5 h-3.5 text-indigo-500" />
                            {opt}
                          </label>
                        ))}
                      </div>
                    )}
                    {f.type === 'photo' && (
                      <div className="rounded-2xl border border-dashed border-slate-400/50 p-4 text-center text-xs text-slate-500 dark:text-slate-400 flex flex-col items-center gap-1.5">
                        <Camera className="w-5 h-5 text-indigo-500" />
                        <span>Tap to capture or attach photo proof</span>
                      </div>
                    )}
                    {f.type === 'signature' && <SignaturePadPreview label={f.label} />}
                    {f.type === 'location' && (
                      <div className="rounded-xl px-3.5 py-2.5 bg-white/45 dark:bg-white/6 border border-slate-900/10 dark:border-white/12 text-xs font-mono-tabular flex items-center gap-2 text-slate-600 dark:text-slate-300">
                        <MapPin className="w-4 h-4 text-indigo-500" />
                        <span>Auto-captures live GPS coordinates (12.9716, 77.5946)</span>
                      </div>
                    )}
                    {f.type === 'rating' && (
                      <div className="flex items-center gap-1.5">
                        {[1, 2, 3, 4, 5].map((star) => {
                          const current = previewRatings[f.id] ?? 0;
                          return (
                            <button
                              key={star}
                              type="button"
                              onClick={() => setPreviewRatings({ ...previewRatings, [f.id]: star })}
                              aria-label={`Rate ${star} out of 5`}
                              className="p-1 cursor-pointer"
                            >
                              <Star
                                className={`w-6 h-6 transition-colors ${
                                  star <= current
                                    ? 'fill-amber-400 text-amber-400'
                                    : 'text-slate-400 dark:text-slate-600'
                                }`}
                              />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SUBMISSIONS TAB */}
          {tab === 'submissions' && (
            <div className="glass-panel rounded-[26px] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    Submissions · {draftName}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {submissions.length} response{submissions.length === 1 ? '' : 's'} submitted by field staff
                  </p>
                </div>
                {draftId && (
                  <button
                    type="button"
                    onClick={handleExportSubmissions}
                    className="btn-primary-glass rounded-full px-4 py-2 text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Export CSV
                  </button>
                )}
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-900/10 dark:border-white/12">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-900/10 dark:border-white/12 text-slate-600 dark:text-slate-300 bg-white/40 dark:bg-white/4">
                      <th className="py-3 pl-4 pr-3">Submitted</th>
                      <th className="py-3 px-3">Employee</th>
                      {draftFields.map((f) => (
                        <th key={f.id} className="py-3 px-3 whitespace-nowrap">
                          {f.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
                    {loadingSubs ? (
                      <tr>
                        <td colSpan={draftFields.length + 2} className="p-4">
                          <div className="h-12 rounded-xl glass-skeleton" />
                        </td>
                      </tr>
                    ) : submissions.length === 0 ? (
                      <tr>
                        <td
                          colSpan={draftFields.length + 2}
                          className="py-12 text-center text-slate-500 dark:text-slate-400"
                        >
                          No submissions recorded for this form yet.
                        </td>
                      </tr>
                    ) : (
                      submissions.map((s) => (
                        <tr key={s._id} className="hover:bg-white/40 dark:hover:bg-white/6">
                          <td className="py-3 pl-4 pr-3 font-mono-tabular whitespace-nowrap">
                            {s.submittedAt.slice(0, 16).replace('T', ' ')}
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                            {s.employeeName}
                          </td>
                          {draftFields.map((f) => {
                            const val = s.answers[f.id];
                            if (
                              (f.type === 'photo' || f.type === 'signature') &&
                              typeof val === 'string' &&
                              val.length > 0
                            ) {
                              return (
                                <td key={f.id} className="py-2 px-3">
                                  <button
                                    type="button"
                                    onClick={() => setLightboxImg({ title: f.label, url: val })}
                                    className="rounded-lg overflow-hidden border border-slate-900/15 dark:border-white/20 bg-white/80 hover:scale-105 transition-transform cursor-pointer"
                                  >
                                    <img
                                      src={val}
                                      alt={f.label}
                                      className="h-10 w-16 object-cover block"
                                    />
                                  </button>
                                </td>
                              );
                            }
                            if (f.type === 'rating' && typeof val === 'number') {
                              return (
                                <td key={f.id} className="py-3 px-3 font-mono-tabular font-bold text-amber-500">
                                  {'★'.repeat(Math.min(5, Math.max(0, Math.round(val))))} ({val}/5)
                                </td>
                              );
                            }
                            return (
                              <td key={f.id} className="py-3 px-3 text-slate-700 dark:text-slate-200 max-w-[200px] truncate">
                                {Array.isArray(val)
                                  ? val.join(', ')
                                  : val && typeof val === 'object'
                                    ? JSON.stringify(val)
                                    : String(val ?? '—')}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Image / Signature Lightbox */}
      <GlassModal
        open={Boolean(lightboxImg)}
        onClose={() => setLightboxImg(null)}
        title={lightboxImg?.title || 'Attachment'}
        maxWidth="max-w-lg"
      >
        {lightboxImg && (
          <div className="rounded-2xl bg-white p-3">
            <img
              src={lightboxImg.url}
              alt={lightboxImg.title}
              className="w-full max-h-[60vh] object-contain"
            />
          </div>
        )}
      </GlassModal>
    </div>
  );
}
