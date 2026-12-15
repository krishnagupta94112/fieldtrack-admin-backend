import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  Map as GoogleMap,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Battery,
  Calendar,
  Camera,
  Check,
  Clock,
  Filter,
  Flag,
  MapPin,
  Navigation,
  Pause,
  Play,
  Route,
  Search,
  ShieldAlert,
  SkipBack,
  SkipForward,
  Timer,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import {
  AvatarCircle,
  GlassModal,
  formatDurationMinutes,
  formatTimeInTz,
} from '../components/GlassUI';
import { useAuth } from '../context/AuthContext';
import { useFallbackPolling, useRealtimeSubscription } from '../context/RealtimeContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import type { BranchDoc, DepartmentDoc, LocationPointDoc, VisitDoc } from '../../server/types';

interface TrackingUserRow {
  userId: string;
  name: string;
  role: string;
  jobTitle: string;
  employeeCode: string;
  branchId: string | null;
  branchName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  attendanceStatus: string;
  isPresent: boolean;
  isLive: boolean;
  inTime: string | null;
  outTime: string | null;
  lateByMinutes: number;
  totalDistanceKm: number;
  totalWorkMinutes: number;
  checkinCount: number;
  waitingMinutes: number;
  locationGapMinutes: number;
  mockLocationCount: number;
  lastLocation: { lat: number; lng: number } | null;
  lastLocationAt: string | null;
  lastBatteryLevel: number | null;
  pointCount: number;
}

interface RouteSegment {
  type: 'solid' | 'gap';
  points: Array<{ lat: number; lng: number; timestamp: string; isMock: boolean; speedKmh: number }>;
  durationMinutes?: number;
  distanceKm?: number;
}

interface TimelineEvent {
  id: string;
  type: 'in' | 'checkin' | 'checkout' | 'waiting' | 'gap' | 'mock' | 'out';
  timestamp: string;
  title: string;
  subtitle: string;
  location?: { lat: number; lng: number; address?: string };
  visitId?: string;
  photoUrl?: string | null;
  notes?: string;
  durationMinutes?: number;
  approvalStatus?: string;
}

interface DayDetailResponse {
  date: string;
  timezone: string;
  user: {
    _id: string;
    name: string;
    jobTitle: string;
    employeeCode: string;
    role: string;
  };
  points: LocationPointDoc[];
  segments: RouteSegment[];
  gaps: Array<{
    startTime: string;
    endTime: string;
    durationMinutes: number;
    from: { lat: number; lng: number };
    to: { lat: number; lng: number };
  }>;
  mockPoints: LocationPointDoc[];
  visits: VisitDoc[];
  timeline: TimelineEvent[];
  summary: {
    totalWorkMinutes: number;
    totalDistanceKm: number;
    checkinCount: number;
    waitingMinutes: number;
    locationGapMinutes: number;
    mockLocationCount: number;
    validPointCount: number;
    totalPointCount: number;
    lastBatteryLevel: number | null;
    lastLocationAt: string | null;
  };
}

function getTodayInTz(tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '12';
  const d = parts.find((p) => p.type === 'day')?.value ?? '13';
  return `${y}-${m}-${d}`;
}

/**
 * Draws solid GPS polylines and dashed GPS-gap polylines imperatively using useRef
 * (never storing imperative SDK instances in React state).
 */
function RoutePolylineLayer({
  segments,
  fitKey,
  focusCoord,
}: {
  segments: RouteSegment[];
  fitKey: string;
  focusCoord: { lat: number; lng: number } | null;
}) {
  const map = useMap();
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFitKeyRef = useRef<string>('');

  useEffect(() => {
    // Clean up existing polylines
    for (const line of polylinesRef.current) {
      line.setMap(null);
    }
    polylinesRef.current = [];

    if (!map || typeof google === 'undefined' || !google.maps) return;

    const bounds = new google.maps.LatLngBounds();
    let hasCoords = false;

    for (const seg of segments) {
      if (seg.points.length < 2) {
        if (seg.points.length === 1) {
          bounds.extend({ lat: seg.points[0].lat, lng: seg.points[0].lng });
          hasCoords = true;
        }
        continue;
      }

      const path = seg.points.map((p) => ({ lat: p.lat, lng: p.lng }));
      for (const pt of path) {
        bounds.extend(pt);
        hasCoords = true;
      }

      if (seg.type === 'solid') {
        // Soft outer glow underlay
        const glowLine = new google.maps.Polyline({
          path,
          geodesic: true,
          strokeColor: '#6366f1',
          strokeOpacity: 0.35,
          strokeWeight: 10,
          map,
          zIndex: 10,
        });
        // Vivid inner core route
        const coreLine = new google.maps.Polyline({
          path,
          geodesic: true,
          strokeColor: '#818cf8',
          strokeOpacity: 0.96,
          strokeWeight: 4,
          map,
          zIndex: 11,
        });
        polylinesRef.current.push(glowLine, coreLine);
      } else {
        // Explicit DASHED segment for GPS Gaps (>15 min) — never pretending a solid route
        const dashedLine = new google.maps.Polyline({
          path,
          geodesic: true,
          strokeOpacity: 0,
          icons: [
            {
              icon: {
                path: 'M 0,-1 0,1',
                strokeOpacity: 0.95,
                strokeColor: '#f43f5e',
                scale: 3.5,
              },
              offset: '0',
              repeat: '16px',
            },
          ],
          map,
          zIndex: 12,
        });
        polylinesRef.current.push(dashedLine);
      }
    }

    if (hasCoords && fitKey && lastFitKeyRef.current !== fitKey) {
      lastFitKeyRef.current = fitKey;
      map.fitBounds(bounds, { top: 80, right: 60, bottom: 110, left: 390 });
    }

    return () => {
      for (const line of polylinesRef.current) {
        line.setMap(null);
      }
      polylinesRef.current = [];
    };
  }, [map, segments, fitKey]);

  useEffect(() => {
    if (map && focusCoord) {
      map.panTo(focusCoord);
    }
  }, [map, focusCoord]);

  return null;
}

function MapStatusFallback({
  children,
  selectedUser,
  detail,
}: {
  children: React.ReactNode;
  selectedUser: TrackingUserRow | null;
  detail: DayDetailResponse | null;
}) {
  const status = useApiLoadingStatus();
  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-950/90 text-slate-200 p-8 text-center">
        <div className="glass-panel rounded-3xl p-6 max-w-md space-y-2">
          <MapPin className="w-8 h-8 text-indigo-400 mx-auto" />
          <div className="font-bold text-base">Unable to load interactive map tiles</div>
          <p className="text-xs text-slate-400">
            Route coordinates, visits, gaps, and timeline for{' '}
            {selectedUser?.name ?? 'selected employee'} remain available in the side panel (
            {detail?.summary.totalPointCount ?? 0} GPS points recorded).
          </p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function TrackingPage() {
  const { company, can } = useAuth();
  const { theme } = useTheme();
  const { pushToast } = useToast();
  const timezone = company?.timezone || 'Asia/Kolkata';

  const mapsApiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

  const [date, setDate] = useState(() => getTodayInTz(timezone));
  const [tab, setTab] = useState<'present' | 'absent'>('present');
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [branchId, setBranchId] = useState('');
  const [departmentId, setDepartmentId] = useState('');

  const [branches, setBranches] = useState<BranchDoc[]>([]);
  const [departments, setDepartments] = useState<DepartmentDoc[]>([]);
  const [rows, setRows] = useState<TrackingUserRow[]>([]);
  const [counts, setCounts] = useState({ present: 0, absent: 0 });
  const [loadingList, setLoadingList] = useState(true);

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DayDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Visit photo/notes drill-down modal
  const [activeVisit, setActiveVisit] = useState<VisitDoc | null>(null);

  // Playback state
  const [playbackIdx, setPlaybackIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2 | 4>(1);
  const [focusCoord, setFocusCoord] = useState<{ lat: number; lng: number } | null>(null);

  // Load filter options once
  useEffect(() => {
    Promise.all([
      apiRequest<{ data: BranchDoc[] }>('/api/branches'),
      apiRequest<{ data: DepartmentDoc[] }>('/api/departments'),
    ])
      .then(([b, d]) => {
        setBranches(b.data);
        setDepartments(d.data);
      })
      .catch(() => {});
  }, []);

  // Load employee tracking list
  const loadTrackingList = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) setLoadingList(true);
      try {
        const params = new URLSearchParams({ date });
        if (search.trim()) params.set('search', search.trim());
        if (branchId) params.set('branchId', branchId);
        if (departmentId) params.set('departmentId', departmentId);

        const res = await apiRequest<{
          data: TrackingUserRow[];
          counts: { present: number; absent: number };
        }>(`/api/tracking?${params.toString()}`);

        setRows(res.data);
        setCounts(res.counts);

        setSelectedUserId((prev) => {
          if (prev && res.data.some((r) => r.userId === prev)) return prev;
          const firstPresent = res.data.find((r) => r.isPresent);
          return firstPresent?.userId ?? res.data[0]?.userId ?? null;
        });
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load tracking list', 'error');
        }
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [date, search, branchId, departmentId, pushToast]
  );

  useEffect(() => {
    void loadTrackingList();
  }, [loadTrackingList]);

  // Load selected employee day route + timeline
  const loadEmployeeDetail = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!selectedUserId) {
        setDetail(null);
        return;
      }
      if (!silent) {
        setLoadingDetail(true);
        setIsPlaying(false);
        setPlaybackIdx(0);
      }
      try {
        const res = await apiRequest<DayDetailResponse>(
          `/api/tracking/${selectedUserId}/day?date=${encodeURIComponent(date)}`
        );
        setDetail(res);
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load day route', 'error');
        }
      } finally {
        if (!silent) setLoadingDetail(false);
      }
    },
    [selectedUserId, date, pushToast]
  );

  useEffect(() => {
    void loadEmployeeDetail();
  }, [loadEmployeeDetail]);

  // Real-time SSE updates: move live GPS markers immediately and refresh route/list silently
  useRealtimeSubscription(
    ['location', 'attendance', 'visit'],
    (evt) => {
      if (evt.entity === 'location') {
        const uid = String(evt.payload.userId || evt.id || '');
        const lat = Number(evt.payload.lat);
        const lng = Number(evt.payload.lng);
        const ts = typeof evt.payload.timestamp === 'string' ? evt.payload.timestamp : evt.at;
        const battery =
          typeof evt.payload.batteryLevel === 'number' ? evt.payload.batteryLevel : undefined;
        const dist =
          typeof evt.payload.totalDistanceKm === 'number'
            ? evt.payload.totalDistanceKm
            : undefined;

        if (uid && Number.isFinite(lat) && Number.isFinite(lng)) {
          setRows((prev) =>
            prev.map((row) =>
              row.userId === uid
                ? {
                    ...row,
                    lastLocation: { lat, lng },
                    lastLocationAt: ts,
                    lastBatteryLevel: battery !== undefined ? battery : row.lastBatteryLevel,
                    totalDistanceKm: dist !== undefined ? dist : row.totalDistanceKm,
                    isPresent: true,
                    isLive: !row.outTime,
                  }
                : row
            )
          );
          if (uid === selectedUserId) {
            void loadEmployeeDetail({ silent: true });
          }
        }
        return;
      }

      // Attendance or visit mutation -> silent refresh of list + selected employee timeline
      void loadTrackingList({ silent: true });
      const subjectUid = String(evt.payload.userId || '');
      if (!subjectUid || subjectUid === selectedUserId) {
        void loadEmployeeDetail({ silent: true });
      }
    },
    () => {
      void loadTrackingList({ silent: true });
      void loadEmployeeDetail({ silent: true });
    }
  );

  useFallbackPolling(() => {
    void loadTrackingList({ silent: true });
    void loadEmployeeDetail({ silent: true });
  }, true);

  const genuinePoints = useMemo(
    () => (detail?.points ?? []).filter((p) => !p.isMock),
    [detail]
  );

  // Route playback animation timer
  useEffect(() => {
    if (!isPlaying || genuinePoints.length <= 1) return;
    const intervalMs = Math.round(950 / playbackSpeed);
    const timer = window.setInterval(() => {
      setPlaybackIdx((prev) => {
        if (prev + 1 >= genuinePoints.length) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, playbackSpeed, genuinePoints.length]);

  const visibleList = useMemo(
    () => rows.filter((r) => (tab === 'present' ? r.isPresent : !r.isPresent)),
    [rows, tab]
  );

  const selectedRow = useMemo(
    () => rows.find((r) => r.userId === selectedUserId) ?? null,
    [rows, selectedUserId]
  );

  const currentPlaybackPoint =
    genuinePoints.length > 0
      ? genuinePoints[Math.min(playbackIdx, genuinePoints.length - 1)]
      : null;

  const handleVisitDecision = async (visitId: string, decision: 'approve' | 'reject') => {
    try {
      await apiRequest(`/api/visits/${visitId}/${decision}`, { method: 'POST' });
      pushToast(`Visit ${decision === 'approve' ? 'approved' : 'rejected'}`, 'success');
      setActiveVisit(null);
      await loadEmployeeDetail();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Action failed', 'error');
    }
  };

  const canApproveVisits = can('visits', 'approve');
  const defaultCenter = useMemo(() => ({ lat: 12.9616, lng: 77.6146 }), []);

  return (
    <div className="relative w-full h-[calc(100vh-3rem)] min-h-[620px] rounded-[28px] overflow-hidden border border-white/20 shadow-2xl">
      {/* Full-Bleed Interactive Google Map */}
      {mapsApiKey ? (
        <APIProvider apiKey={mapsApiKey} language="en" region="IN" libraries={['marker']}>
          <MapStatusFallback selectedUser={selectedRow} detail={detail}>
            <div className="w-full h-full" data-testid="tracking-google-map">
              <GoogleMap
                mapId="DEMO_MAP_ID"
                defaultCenter={defaultCenter}
                defaultZoom={12}
                gestureHandling="greedy"
                disableDefaultUI={true}
                colorScheme={theme === 'dark' ? 'DARK' : 'LIGHT'}
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                style={{ width: '100%', height: '100%' }}
              >
                <RoutePolylineLayer
                  segments={detail?.segments ?? []}
                  fitKey={`${selectedUserId ?? ''}-${date}-${detail ? 'loaded' : 'empty'}`}
                  focusCoord={focusCoord}
                />

                {/* Start (IN) Marker */}
                {genuinePoints.length > 0 && (
                  <AdvancedMarker
                    position={{
                      lat: genuinePoints[0].latitude,
                      lng: genuinePoints[0].longitude,
                    }}
                    title="Shift Check-In (IN)"
                  >
                    <div className="px-2.5 py-1 rounded-full bg-emerald-500 text-white text-[11px] font-extrabold shadow-lg border-2 border-white flex items-center gap-1">
                      <span>IN</span>
                    </div>
                  </AdvancedMarker>
                )}

                {/* End (OUT / Last) Marker */}
                {genuinePoints.length > 1 && (
                  <AdvancedMarker
                    position={{
                      lat: genuinePoints[genuinePoints.length - 1].latitude,
                      lng: genuinePoints[genuinePoints.length - 1].longitude,
                    }}
                    title={selectedRow?.outTime ? 'Shift Check-Out (OUT)' : 'Latest GPS Location'}
                  >
                    <div className="px-2.5 py-1 rounded-full bg-slate-900 text-white text-[11px] font-extrabold shadow-lg border-2 border-indigo-400">
                      {selectedRow?.outTime ? 'OUT' : 'LIVE'}
                    </div>
                  </AdvancedMarker>
                )}

                {/* Visit Check-In Markers */}
                {(detail?.visits ?? []).map((v, idx) => (
                  <AdvancedMarker
                    key={v._id}
                    position={{ lat: v.checkinLocation.lat, lng: v.checkinLocation.lng }}
                    title={`${v.customerName} (${v.eventType})`}
                    onClick={() => setActiveVisit(v)}
                  >
                    <button
                      type="button"
                      aria-label={`Inspect visit ${v.customerName}`}
                      className={`group flex flex-col items-center cursor-pointer`}
                    >
                      <div
                        className={`w-9 h-9 rounded-full flex items-center justify-center font-extrabold text-xs text-white shadow-xl border-2 border-white transition-transform group-hover:scale-110 ${
                          v.status === 'ongoing'
                            ? 'bg-gradient-to-br from-amber-500 to-orange-600'
                            : 'bg-gradient-to-br from-blue-500 to-violet-600'
                        }`}
                      >
                        V{idx + 1}
                      </div>
                      <span className="mt-1 px-2 py-0.5 rounded-md bg-slate-950/85 text-white text-[10px] font-semibold whitespace-nowrap border border-white/20 shadow">
                        {v.customerName}
                      </span>
                    </button>
                  </AdvancedMarker>
                ))}

                {/* GPS Gap Midpoint Markers */}
                {(detail?.gaps ?? []).map((gap, i) => (
                  <AdvancedMarker
                    key={`gap-${i}`}
                    position={{
                      lat: (gap.from.lat + gap.to.lat) / 2,
                      lng: (gap.from.lng + gap.to.lng) / 2,
                    }}
                    title={`GPS Gap: ${gap.durationMinutes} min`}
                  >
                    <div className="px-2 py-0.5 rounded-full bg-rose-600/95 text-white text-[10px] font-bold border border-white/50 shadow-lg flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      <span>GAP {gap.durationMinutes}m</span>
                    </div>
                  </AdvancedMarker>
                ))}

                {/* Mock Location Warning Markers */}
                {(detail?.mockPoints ?? []).map((mp) => (
                  <AdvancedMarker
                    key={`mock-${mp._id}`}
                    position={{ lat: mp.latitude, lng: mp.longitude }}
                    title="Mock GPS Flagged"
                  >
                    <div className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold border-2 border-amber-300 shadow-lg flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" />
                      <span>MOCK GPS</span>
                    </div>
                  </AdvancedMarker>
                ))}

                {/* Active Route Playback Marker */}
                {currentPlaybackPoint && (
                  <AdvancedMarker
                    position={{
                      lat: currentPlaybackPoint.latitude,
                      lng: currentPlaybackPoint.longitude,
                    }}
                    title={`Playback: ${formatTimeInTz(currentPlaybackPoint.timestamp, timezone)}`}
                    zIndex={50}
                  >
                    <div className="w-10 h-10 rounded-full bg-sky-500/30 border-2 border-sky-300 flex items-center justify-center shadow-[0_0_24px_rgba(56,189,248,0.85)]">
                      <div className="w-6 h-6 rounded-full bg-gradient-to-br from-sky-400 to-indigo-600 border-2 border-white flex items-center justify-center text-white">
                        <Navigation className="w-3 h-3" />
                      </div>
                    </div>
                  </AdvancedMarker>
                )}
              </GoogleMap>
            </div>
          </MapStatusFallback>
        </APIProvider>
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-slate-950 text-slate-200 p-8 text-center">
          <div className="glass-panel rounded-3xl p-6 max-w-md space-y-2">
            <MapPin className="w-8 h-8 text-indigo-400 mx-auto" />
            <div className="font-bold">Google Maps API Key Not Configured</div>
            <p className="text-xs text-slate-400">
              Add VITE_GOOGLE_MAPS_API_KEY in environment secrets to enable map tiles. Route
              telemetry and timeline remain active in the side panel.
            </p>
          </div>
        </div>
      )}

      {/* Top Floating Map Legend Pill (Right side) */}
      <div className="hidden md:flex absolute top-4 right-4 z-20 glass-panel rounded-full px-4 py-2 items-center gap-4 text-xs font-semibold text-slate-900 dark:text-white">
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-1 rounded-full bg-indigo-500" />
          GPS Route
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dashed border-rose-500" />
          GPS Gap (&gt;15m)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600" />
          Mock Flag
        </span>
      </div>

      {/* Floating Liquid Glass Left Side Panel */}
      <aside className="absolute top-3 left-3 bottom-20 lg:bottom-4 w-[calc(100%-1.5rem)] sm:w-[358px] z-20 glass-panel rounded-[26px] p-4 flex flex-col gap-3 overflow-hidden">
        {/* Header + Date + Filters Toggle */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Tracking
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
              LIVE
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <label className="glass-input rounded-full px-2.5 py-1 text-xs font-mono-tabular flex items-center gap-1 cursor-pointer">
              <Calendar className="w-3.5 h-3.5 text-indigo-400" />
              <span className="sr-only">Tracking date</span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                aria-label="Tracking date"
                className="bg-transparent focus:outline-none w-[108px] cursor-pointer"
              />
            </label>
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              aria-label="Toggle branch and department filters"
              className={`p-2 rounded-full cursor-pointer min-w-[34px] min-h-[34px] flex items-center justify-center ${
                showFilters ? 'nav-pill-active' : 'btn-secondary-glass'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search employees..."
            aria-label="Search tracked employees"
            className="glass-input w-full rounded-2xl pl-9 pr-3 py-2 text-xs"
          />
        </div>

        {/* Optional Filters */}
        {showFilters && (
          <div className="grid grid-cols-2 gap-2">
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              aria-label="Filter tracking by branch"
              className="glass-input rounded-xl px-2.5 py-1.5 text-xs"
            >
              <option value="">All Branches</option>
              {branches.map((b) => (
                <option key={b._id} value={b._id}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              aria-label="Filter tracking by department"
              className="glass-input rounded-xl px-2.5 py-1.5 text-xs"
            >
              <option value="">All Depts</option>
              {departments.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Present / Absent Segmented Control */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-slate-900/8 dark:bg-white/10">
          <button
            type="button"
            onClick={() => setTab('present')}
            className={`rounded-xl py-1.5 text-xs font-bold transition-all cursor-pointer min-h-[34px] ${
              tab === 'present'
                ? 'bg-white dark:bg-white/25 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Present ({counts.present})
          </button>
          <button
            type="button"
            onClick={() => setTab('absent')}
            className={`rounded-xl py-1.5 text-xs font-bold transition-all cursor-pointer min-h-[34px] ${
              tab === 'absent'
                ? 'bg-white dark:bg-white/25 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Absent ({counts.absent})
          </button>
        </div>

        {/* Employee List */}
        <div className="space-y-1.5 max-h-[188px] overflow-y-auto pr-1">
          {loadingList ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-14 rounded-2xl glass-skeleton" />
            ))
          ) : visibleList.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No {tab} staff on {date}.
            </div>
          ) : (
            visibleList.map((row) => {
              const active = row.userId === selectedUserId;
              return (
                <button
                  key={row.userId}
                  type="button"
                  onClick={() => {
                    setSelectedUserId(row.userId);
                    if (row.lastLocation) setFocusCoord(row.lastLocation);
                  }}
                  className={`w-full text-left rounded-2xl p-2.5 flex items-center gap-2.5 transition-all cursor-pointer ${
                    active
                      ? 'bg-indigo-500/20 dark:bg-indigo-500/28 border border-indigo-400/60 shadow-sm'
                      : 'bg-white/40 dark:bg-white/5 border border-transparent hover:bg-white/70 dark:hover:bg-white/10'
                  }`}
                >
                  <AvatarCircle name={row.name} size="sm" online={row.isPresent} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {row.name}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {row.mockLocationCount > 0 && (
                          <span
                            title="Mock GPS flagged"
                            className="px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-700 dark:text-rose-200 text-[9px] font-extrabold"
                          >
                            MOCK
                          </span>
                        )}
                        {row.locationGapMinutes > 0 && (
                          <span
                            title="GPS gap detected"
                            className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-800 dark:text-amber-200 text-[9px] font-extrabold"
                          >
                            GAP
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300/80 truncate font-mono-tabular">
                      {row.jobTitle || row.role} · {row.totalDistanceKm} km
                      {row.lastBatteryLevel !== null ? ` · ${row.lastBatteryLevel}%` : ''}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Selected Employee Route Summary + Chronological Timeline */}
        {selectedRow && (
          <div className="flex-1 min-h-0 flex flex-col rounded-[20px] bg-white/50 dark:bg-slate-950/45 border border-slate-900/10 dark:border-white/12 p-3 overflow-hidden">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-900/8 dark:border-white/10">
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                  {selectedRow.name} — Route Summary
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {detail?.summary.validPointCount ?? 0}/{detail?.summary.totalPointCount ?? 0} GPS
                  pts · Updated {formatTimeInTz(detail?.summary.lastLocationAt, timezone)}
                </div>
              </div>
              {detail?.summary.lastBatteryLevel !== null && detail?.summary.lastBatteryLevel !== undefined && (
                <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular font-bold text-emerald-600 dark:text-emerald-300 shrink-0">
                  <Battery className="w-3.5 h-3.5" />
                  {detail.summary.lastBatteryLevel}%
                </span>
              )}
            </div>

            {loadingDetail ? (
              <div className="space-y-2 py-3">
                <div className="h-12 rounded-xl glass-skeleton" />
                <div className="h-24 rounded-xl glass-skeleton" />
              </div>
            ) : detail ? (
              <>
                {/* 4 Compact Route Stats */}
                <div className="grid grid-cols-4 gap-1.5 py-2.5 text-center border-b border-slate-900/8 dark:border-white/10">
                  <div>
                    <Clock className="w-3.5 h-3.5 mx-auto text-sky-500 mb-0.5" />
                    <div className="text-xs font-extrabold font-mono-tabular text-slate-900 dark:text-white">
                      {formatDurationMinutes(detail.summary.totalWorkMinutes)}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Hours</div>
                  </div>
                  <div>
                    <Route className="w-3.5 h-3.5 mx-auto text-indigo-500 mb-0.5" />
                    <div className="text-xs font-extrabold font-mono-tabular text-slate-900 dark:text-white">
                      {detail.summary.totalDistanceKm} km
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Distance</div>
                  </div>
                  <div>
                    <Flag className="w-3.5 h-3.5 mx-auto text-violet-500 mb-0.5" />
                    <div className="text-xs font-extrabold font-mono-tabular text-slate-900 dark:text-white">
                      {detail.summary.checkinCount}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Visits</div>
                  </div>
                  <div>
                    <Timer className="w-3.5 h-3.5 mx-auto text-amber-500 mb-0.5" />
                    <div className="text-xs font-extrabold font-mono-tabular text-slate-900 dark:text-white">
                      {detail.summary.waitingMinutes}m
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Waiting</div>
                  </div>
                </div>

                {/* Gap / Mock Honest Integrity Banner */}
                {(detail.summary.locationGapMinutes > 0 || detail.summary.mockLocationCount > 0) && (
                  <div className="mt-2 rounded-xl px-2.5 py-1.5 bg-rose-500/12 border border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-200 flex flex-wrap items-center gap-2 font-medium">
                    {detail.summary.locationGapMinutes > 0 && (
                      <span>Gap: {detail.summary.locationGapMinutes}m (excluded from km)</span>
                    )}
                    {detail.summary.mockLocationCount > 0 && (
                      <span>Mock GPS: {detail.summary.mockLocationCount} flagged</span>
                    )}
                  </div>
                )}

                {/* Chronological Activity Timeline */}
                <div className="flex-1 overflow-y-auto mt-2 space-y-2 pr-1">
                  {detail.timeline.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                      No timeline events logged for {date}.
                    </div>
                  ) : (
                    detail.timeline.map((ev) => {
                      const dotColor =
                        ev.type === 'in'
                          ? 'bg-emerald-500'
                          : ev.type === 'out'
                            ? 'bg-slate-400'
                            : ev.type === 'gap'
                              ? 'bg-amber-500'
                              : ev.type === 'mock'
                                ? 'bg-rose-600'
                                : ev.type === 'waiting'
                                  ? 'bg-cyan-500'
                                  : 'bg-indigo-500';

                      const linkedVisit = ev.visitId
                        ? detail.visits.find((v) => v._id === ev.visitId) ?? null
                        : null;

                      return (
                        <div
                          key={ev.id}
                          className="rounded-xl p-2 bg-white/55 dark:bg-white/6 border border-slate-900/6 dark:border-white/8 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                              <span className="font-bold text-slate-900 dark:text-white truncate">
                                {ev.title}
                              </span>
                            </div>
                            <span className="font-mono-tabular text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                              {formatTimeInTz(ev.timestamp, timezone)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300/85 mt-0.5 pl-4">
                            {ev.subtitle}
                          </p>
                          {linkedVisit && (
                            <div className="pl-4 mt-1.5 flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setActiveVisit(linkedVisit)}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                              >
                                <Camera className="w-3 h-3" />
                                <span>
                                  {linkedVisit.photoUrl ? 'View Photo & Notes' : 'View Notes'}
                                </span>
                              </button>
                              {linkedVisit.approvalStatus === 'pending' && (
                                <span className="text-[10px] font-bold text-amber-600 dark:text-amber-300">
                                  · Pending Approval
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : null}
          </div>
        )}
      </aside>

      {/* Bottom Floating Liquid Glass Route Playback Bar */}
      {genuinePoints.length > 0 && (
        <div className="absolute bottom-4 left-3 right-3 sm:left-[382px] sm:right-6 z-20 flex justify-center pointer-events-none">
          <div className="pointer-events-auto glass-panel rounded-full px-4 py-2.5 flex items-center gap-3 w-full max-w-[600px]">
            <button
              type="button"
              onClick={() => {
                if (playbackIdx >= genuinePoints.length - 1) setPlaybackIdx(0);
                setIsPlaying((p) => !p);
              }}
              aria-label={isPlaying ? 'Pause route playback' : 'Play route playback'}
              className="btn-primary-glass w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>

            <div className="text-xs font-mono-tabular font-bold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              {formatTimeInTz(currentPlaybackPoint?.timestamp, timezone)}
              <span className="opacity-50">
                {' '}
                / {formatTimeInTz(genuinePoints[genuinePoints.length - 1]?.timestamp, timezone)}
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(0, genuinePoints.length - 1)}
              value={playbackIdx}
              onChange={(e) => {
                setIsPlaying(false);
                setPlaybackIdx(Number(e.target.value));
              }}
              aria-label="Route playback timeline slider"
              className="flex-1 accent-indigo-500 cursor-pointer"
            />

            <div className="hidden sm:flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setPlaybackIdx((i) => Math.max(0, i - 1));
                }}
                aria-label="Previous GPS point"
                className="p-1.5 rounded-full hover:bg-slate-900/10 dark:hover:bg-white/10 cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setPlaybackIdx((i) => Math.min(genuinePoints.length - 1, i + 1));
                }}
                aria-label="Next GPS point"
                className="p-1.5 rounded-full hover:bg-slate-900/10 dark:hover:bg-white/10 cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setPlaybackSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))
                }
                aria-label="Cycle playback speed"
                className="px-2 py-1 rounded-full btn-secondary-glass text-[11px] font-mono-tabular font-bold cursor-pointer min-w-[36px]"
              >
                {playbackSpeed}x
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Visit Photo Proof & Notes Drill-Down Modal */}
      <GlassModal
        open={Boolean(activeVisit)}
        onClose={() => setActiveVisit(null)}
        title={activeVisit?.customerName || 'Visit Details'}
        subtitle={
          activeVisit
            ? `${activeVisit.eventType.toUpperCase()} · Check-in ${formatTimeInTz(
                activeVisit.checkinTime,
                timezone
              )}${
                activeVisit.checkoutTime
                  ? ` · Check-out ${formatTimeInTz(activeVisit.checkoutTime, timezone)}`
                  : ' · Ongoing'
              }`
            : ''
        }
        maxWidth="max-w-xl"
      >
        {activeVisit && (
          <div className="space-y-4">
            {activeVisit.photoUrl ? (
              <div className="rounded-2xl overflow-hidden border border-slate-900/10 dark:border-white/15 bg-slate-950/40">
                <img
                  src={activeVisit.photoUrl}
                  alt={`Photo proof for ${activeVisit.customerName}`}
                  referrerPolicy="no-referrer"
                  className="w-full max-h-64 object-cover"
                />
              </div>
            ) : (
              <div className="rounded-2xl p-6 text-center bg-slate-900/5 dark:bg-white/5 border border-dashed border-slate-900/15 dark:border-white/15 text-xs text-slate-500 dark:text-slate-400">
                No photo uploaded for this visit.
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl p-3 bg-white/50 dark:bg-white/8">
                <div className="text-slate-500 dark:text-slate-400">Duration</div>
                <div className="font-bold font-mono-tabular text-sm mt-0.5">
                  {activeVisit.status === 'completed'
                    ? `${activeVisit.durationMinutes} min`
                    : 'Ongoing'}
                </div>
              </div>
              <div className="rounded-xl p-3 bg-white/50 dark:bg-white/8">
                <div className="text-slate-500 dark:text-slate-400">People Met</div>
                <div className="font-bold font-mono-tabular text-sm mt-0.5">
                  {activeVisit.peopleMetCount}
                </div>
              </div>
              <div className="rounded-xl p-3 bg-white/50 dark:bg-white/8">
                <div className="text-slate-500 dark:text-slate-400">Approval</div>
                <div className="font-bold capitalize text-sm mt-0.5">
                  {activeVisit.approvalStatus}
                </div>
              </div>
            </div>

            <div className="rounded-2xl p-4 bg-white/50 dark:bg-white/6 border border-slate-900/8 dark:border-white/10">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                Field Notes
              </div>
              <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                {activeVisit.notes || 'No notes recorded.'}
              </p>
              {activeVisit.checkinLocation.address && (
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 font-mono-tabular">
                  {activeVisit.checkinLocation.address} (
                  {activeVisit.checkinLocation.lat.toFixed(4)},{' '}
                  {activeVisit.checkinLocation.lng.toFixed(4)})
                </p>
              )}
            </div>

            {canApproveVisits && activeVisit.approvalStatus === 'pending' && (
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => handleVisitDecision(activeVisit._id, 'reject')}
                  className="px-5 py-2.5 rounded-full bg-rose-500/20 text-rose-700 dark:text-rose-200 border border-rose-500/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                >
                  <X className="w-4 h-4" />
                  <span>Reject Visit</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleVisitDecision(activeVisit._id, 'approve')}
                  className="btn-primary-glass px-5 py-2.5 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                >
                  <Check className="w-4 h-4" />
                  <span>Approve Visit</span>
                </button>
              </div>
            )}
          </div>
        )}
      </GlassModal>
    </div>
  );
}
