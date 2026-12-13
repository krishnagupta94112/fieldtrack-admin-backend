import React, { useCallback, useEffect, useState } from 'react';
import { Maximize2, RefreshCw, Users, ZoomIn, ZoomOut } from 'lucide-react';
import { apiRequest } from '../api/client';
import { AvatarCircle } from '../components/GlassUI';

interface OrgNode {
  id: string;
  name: string;
  role: string;
  jobTitle: string;
  employeeCode: string;
  branchName: string | null;
  departmentName: string | null;
  status: string;
  isOnlineToday: boolean;
  directReportsCount: number;
  totalReportsCount: number;
  children: OrgNode[];
}

interface OrgTreeResponse {
  roots: OrgNode[];
  summary: {
    totalUsers: number;
    onlineToday: number;
    offlineToday: number;
  };
}

function OrgTreeBranch({ node }: { node: OrgNode }) {
  return (
    <div className="flex flex-col items-center">
      {/* Liquid Glass Node Card */}
      <div className="glass-card glass-card-hover rounded-[20px] px-3 py-3 w-[192px] flex items-center gap-2.5">
        <AvatarCircle name={node.name} size="sm" online={node.isOnlineToday} />
        <div className="min-w-0 flex-1">
          <div className="font-bold text-xs text-slate-900 dark:text-white truncate">
            {node.name}
          </div>
          <div className="text-[11px] text-slate-600 dark:text-indigo-200/80 truncate capitalize">
            {node.jobTitle || node.role.replace('_', ' ')}
          </div>
          <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-900/6 dark:bg-white/10 border border-slate-900/8 dark:border-white/14 text-slate-700 dark:text-slate-200 tabular-num">
            <Users className="w-2.5 h-2.5 text-indigo-500 dark:text-indigo-300" />
            <span>
              {node.totalReportsCount}{' '}
              {node.totalReportsCount === 1 ? 'report' : 'reports'}
            </span>
          </div>
        </div>
      </div>

      {/* Children with glowing connector lines */}
      {node.children.length > 0 && (
        <div className="flex flex-col items-center">
          <div className="w-0.5 h-6 bg-gradient-to-b from-indigo-400/90 to-violet-400/70" />
          <div className="relative flex items-start justify-center gap-3.5 pt-0">
            {node.children.length > 1 && (
              <div
                aria-hidden="true"
                className="absolute top-0 left-[96px] right-[96px] h-0.5 bg-gradient-to-r from-sky-400/70 via-indigo-400/90 to-violet-400/70"
              />
            )}
            {node.children.map((child) => (
              <div key={child.id} className="flex flex-col items-center">
                <div className="w-0.5 h-5 bg-gradient-to-b from-indigo-400/80 to-sky-400/70" />
                <OrgTreeBranch node={child} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function OrgStructurePage() {
  const [data, setData] = useState<OrgTreeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(1);

  const loadTree = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<OrgTreeResponse>('/api/users/org-tree');
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTree();
  }, [loadTree]);

  return (
    <div className="space-y-5 max-w-[1400px] mx-auto">
      {/* Header + Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Org Structure
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            Reporting hierarchy tree across teams, managers, and field staff
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
            className="btn-secondary-glass rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
            <span>Zoom in</span>
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
            className="btn-secondary-glass rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
            <span>Zoom out</span>
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="btn-secondary-glass rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
            <span>Fit ({Math.round(zoom * 100)}%)</span>
          </button>
          <button
            type="button"
            onClick={loadTree}
            className="btn-secondary-glass rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Interactive Zoomable Tree Canvas */}
      <div className="glass-panel rounded-[28px] p-6 min-h-[560px] relative overflow-auto">
        {data && (
          <div className="flex justify-end mb-4">
            <div className="inline-flex items-center gap-3 px-4 py-1.5 rounded-full bg-white/60 dark:bg-white/10 border border-slate-900/10 dark:border-white/15 text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-num">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                Present: {data.summary.onlineToday}
              </span>
              <span className="opacity-40">·</span>
              <span>Offline: {data.summary.offlineToday}</span>
              <span className="opacity-40">·</span>
              <span>Total: {data.summary.totalUsers}</span>
            </div>
          </div>
        )}

        {loading ? (
          <div className="h-80 flex items-center justify-center">
            <div className="w-64 h-24 rounded-2xl glass-skeleton" />
          </div>
        ) : data && data.roots.length > 0 ? (
          <div
            className="flex justify-center pt-4 pb-10 origin-top transition-transform duration-200"
            style={{ transform: `scale(${zoom})` }}
          >
            <div className="flex gap-10">
              {data.roots.map((root) => (
                <OrgTreeBranch key={root.id} node={root} />
              ))}
            </div>
          </div>
        ) : (
          <div className="h-80 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
            No organizational hierarchy found. Add users and assign reporting managers.
          </div>
        )}
      </div>
    </div>
  );
}
