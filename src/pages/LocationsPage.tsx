import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Edit3, MapPin, Plus, Search, Trash2, Users } from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { GlassModal } from '../components/GlassUI';
import { LocationsRadiusMap, MapPinPicker } from '../components/MapPinPicker';
import { useAuth, type SafeUser } from '../context/AuthContext';
import { useFallbackPolling, useRealtimeSubscription } from '../context/RealtimeContext';
import { useToast } from '../context/ToastContext';
import type { LocationDoc } from '../../server/types';

export function LocationsPage() {
  const { can } = useAuth();
  const { pushToast } = useToast();

  const [locations, setLocations] = useState<LocationDoc[]>([]);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Add / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LocationDoc | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    address: '',
    latitude: '12.9716',
    longitude: '77.5946',
    radiusMeters: '100',
    assignedUserIds: [] as string[],
    notes: '',
    status: 'active' as 'active' | 'inactive',
  });

  const loadAll = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) setLoading(true);
      try {
        const [lRes, uRes] = await Promise.all([
          apiRequest<{ data: LocationDoc[] }>(
            `/api/locations${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''}`
          ),
          apiRequest<{ data: SafeUser[] }>('/api/users?limit=100'),
        ]);
        setLocations(lRes.data);
        setUsers(uRes.data.filter((u) => u.status === 'active'));
        if (lRes.data.length > 0 && !selectedId) {
          setSelectedId(lRes.data[0]._id);
        }
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load locations', 'error');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [search, selectedId, pushToast]
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useRealtimeSubscription(
    ['saved_location'],
    () => {
      void loadAll({ silent: true });
    },
    () => {
      void loadAll({ silent: true });
    }
  );

  useFallbackPolling(() => {
    void loadAll({ silent: true });
  }, true);

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setForm({
      name: '',
      address: '',
      latitude: '12.9716',
      longitude: '77.5946',
      radiusMeters: '100',
      assignedUserIds: [],
      notes: '',
      status: 'active',
    });
    setModalOpen(true);
  };

  const openEdit = (loc: LocationDoc) => {
    setEditing(loc);
    setFormError(null);
    setForm({
      name: loc.name,
      address: loc.address,
      latitude: String(loc.latitude),
      longitude: String(loc.longitude),
      radiusMeters: String(loc.radiusMeters),
      assignedUserIds: loc.assignedUserIds || [],
      notes: loc.notes,
      status: loc.status,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.name.trim() || form.name.trim().length < 2) {
      setFormError('Location Name is required (at least 2 characters).');
      return;
    }

    const latRaw = form.latitude.trim();
    const lngRaw = form.longitude.trim();
    if (!latRaw || !lngRaw) {
      setFormError(
        'Latitude and Longitude are required. Search a location, click/drag the map pin, or type coordinates.'
      );
      return;
    }

    const latNum = Number(latRaw);
    const lngNum = Number(lngRaw);
    const radNum = Number(form.radiusMeters);

    if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
      setFormError('Latitude must be a valid number between -90 and 90.');
      return;
    }
    if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
      setFormError('Longitude must be a valid number between -180 and 180.');
      return;
    }
    if (!Number.isFinite(radNum) || radNum < 20 || radNum > 20000) {
      setFormError('Radius must be between 20 and 20,000 meters.');
      return;
    }

    const payload = {
      name: form.name.trim(),
      address: form.address.trim(),
      latitude: latNum,
      longitude: lngNum,
      radiusMeters: radNum,
      assignedUserIds: form.assignedUserIds,
      notes: form.notes.trim(),
      status: form.status,
    };

    setSaving(true);
    try {
      if (editing) {
        await apiRequest(`/api/locations/${editing._id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        pushToast('Location updated', 'success');
      } else {
        const res = await apiRequest<{ location: LocationDoc }>('/api/locations', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSelectedId(res.location._id);
        pushToast('Location created', 'success');
      }
      setModalOpen(false);
      await loadAll();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Save failed';
      setFormError(msg);
      pushToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (loc: LocationDoc) => {
    try {
      await apiRequest(`/api/locations/${loc._id}`, { method: 'DELETE' });
      pushToast(`Deleted ${loc.name}`, 'info');
      if (selectedId === loc._id) setSelectedId(null);
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  };

  const toggleUser = (uid: string) => {
    setForm((prev) => ({
      ...prev,
      assignedUserIds: prev.assignedUserIds.includes(uid)
        ? prev.assignedUserIds.filter((id) => id !== uid)
        : [...prev.assignedUserIds, uid],
    }));
  };

  const userNameMap = new Map(users.map((u) => [u._id, u.name]));

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Locations
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            Reusable geofenced work sites, depots, and task/attendance target zones
          </p>
        </div>
        {can('locations', 'create') && (
          <button
            type="button"
            onClick={openCreate}
            className="btn-primary-glass rounded-full px-5 py-2.5 text-xs font-bold flex items-center gap-1.5 min-h-[42px] cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Add Location
          </button>
        )}
      </div>

      {/* Split List + Map with Radius Circles */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-5 glass-panel rounded-[26px] p-4 flex flex-col gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search locations..."
              className="glass-input w-full rounded-full pl-10 pr-4 py-2 text-xs min-h-[38px]"
            />
          </div>

          <div className="space-y-2.5 flex-1 overflow-y-auto max-h-[560px] pr-1">
            {loading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-24 rounded-2xl glass-skeleton" />
              ))
            ) : locations.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">No locations found.</div>
            ) : (
              locations.map((loc) => {
                const isSelected = loc._id === selectedId;
                return (
                  <div
                    key={loc._id}
                    onClick={() => setSelectedId(loc._id)}
                    className={`rounded-2xl p-4 border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-500/15 border-indigo-400/55 shadow-md'
                        : 'bg-white/45 dark:bg-white/6 border-slate-900/8 dark:border-white/10 hover:border-indigo-400/35'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                          <MapPin className="w-4 h-4 text-indigo-500 shrink-0" />
                          {loc.name}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                          {loc.address}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono-tabular text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                        {loc.radiusMeters}m
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-3 pt-2 border-t border-slate-900/6 dark:border-white/8">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
                        <Users className="w-3.5 h-3.5 shrink-0" />
                        {loc.assignedUserIds.length > 0
                          ? loc.assignedUserIds
                              .map((id) => userNameMap.get(id) || 'Staff')
                              .slice(0, 3)
                              .join(', ')
                          : 'All company staff'}
                      </div>
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        {can('locations', 'edit') && (
                          <button
                            type="button"
                            onClick={() => openEdit(loc)}
                            aria-label={`Edit ${loc.name}`}
                            className="p-1.5 rounded-lg btn-secondary-glass cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {can('locations', 'delete') && (
                          <button
                            type="button"
                            onClick={() => handleDelete(loc)}
                            aria-label={`Delete ${loc.name}`}
                            className="p-1.5 rounded-lg btn-secondary-glass hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="xl:col-span-7 glass-panel rounded-[26px] p-3 min-h-[480px] flex flex-col">
          <div className="flex-1 rounded-2xl overflow-hidden min-h-[450px]">
            <LocationsRadiusMap
              items={locations.map((l) => ({
                id: l._id,
                name: l.name,
                lat: l.latitude,
                lng: l.longitude,
                radiusMeters: l.radiusMeters,
              }))}
              selectedId={selectedId}
              onSelect={(id) => setSelectedId(id)}
            />
          </div>
        </div>
      </div>

      {/* Add / Edit Location Modal */}
      <GlassModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add Geofenced Location'}
        subtitle="Usable as attendance restriction site, visit target, or task location"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} noValidate className="space-y-4">
          {formError && (
            <div
              role="alert"
              data-testid="location-form-error"
              className="rounded-2xl px-4 py-3 text-xs font-semibold bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-200 flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="loc-name" className="block text-xs font-semibold mb-1">
                Location Name *
              </label>
              <input
                id="loc-name"
                type="text"
                value={form.name}
                onChange={(e) => {
                  setFormError(null);
                  setForm({ ...form, name: e.target.value });
                }}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="loc-radius" className="block text-xs font-semibold mb-1">
                Radius (meters) *
              </label>
              <input
                id="loc-radius"
                type="number"
                min={20}
                max={20000}
                value={form.radiusMeters}
                onChange={(e) => {
                  setFormError(null);
                  setForm({ ...form, radiusMeters: e.target.value });
                }}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
              />
            </div>
          </div>

          <div className="rounded-xl px-3.5 py-2.5 bg-white/35 dark:bg-white/5 border border-slate-900/8 dark:border-white/10">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="loc-radius-slider" className="font-semibold text-slate-600 dark:text-slate-300">
                Geofence Radius Slider
              </label>
              <span className="font-mono-tabular font-bold text-indigo-600 dark:text-indigo-300">
                {Number(form.radiusMeters) || 100}m
              </span>
            </div>
            <input
              id="loc-radius-slider"
              data-testid="location-radius-slider"
              type="range"
              min={20}
              max={2000}
              step={10}
              value={Math.min(2000, Math.max(20, Number(form.radiusMeters) || 100))}
              onChange={(e) => {
                setFormError(null);
                setForm({ ...form, radiusMeters: e.target.value });
              }}
              className="w-full accent-indigo-500 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
              <span>20m</span>
              <span>100m default</span>
              <span>2,000m</span>
            </div>
          </div>

          <div>
            <label htmlFor="loc-address" className="block text-xs font-semibold mb-1">
              Address
            </label>
            <input
              id="loc-address"
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          <MapPinPicker
            testId="location-google-map"
            lat={form.latitude.trim() !== '' ? Number(form.latitude) : null}
            lng={form.longitude.trim() !== '' ? Number(form.longitude) : null}
            radiusMeters={Number(form.radiusMeters) || 100}
            onChange={(lat, lng, formattedAddress) => {
              setFormError(null);
              setForm((f) => ({
                ...f,
                latitude: String(lat),
                longitude: String(lng),
                address: formattedAddress || f.address,
              }));
            }}
          />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="loc-lat" className="block text-xs font-semibold mb-1">
                Latitude *
              </label>
              <input
                id="loc-lat"
                type="number"
                step="any"
                value={form.latitude}
                onChange={(e) => {
                  setFormError(null);
                  setForm({ ...form, latitude: e.target.value });
                }}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="loc-lng" className="block text-xs font-semibold mb-1">
                Longitude *
              </label>
              <input
                id="loc-lng"
                type="number"
                step="any"
                value={form.longitude}
                onChange={(e) => {
                  setFormError(null);
                  setForm({ ...form, longitude: e.target.value });
                }}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">
              Assign Users ({form.assignedUserIds.length} selected)
            </label>
            <div className="max-h-36 overflow-y-auto rounded-2xl border border-slate-900/12 dark:border-white/15 p-2.5 grid grid-cols-2 gap-1.5 bg-white/40 dark:bg-white/5">
              {users.map((u) => (
                <label
                  key={u._id}
                  className="flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-white/50 dark:hover:bg-white/10 cursor-pointer text-xs"
                >
                  <input
                    type="checkbox"
                    checked={form.assignedUserIds.includes(u._id)}
                    onChange={() => toggleUser(u._id)}
                    className="accent-indigo-500"
                  />
                  <span className="truncate font-semibold">{u.name}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/10 dark:border-white/12">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-primary-glass rounded-full px-6 py-2 text-xs font-bold cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Location'}
            </button>
          </div>
        </form>
      </GlassModal>
    </div>
  );
}
