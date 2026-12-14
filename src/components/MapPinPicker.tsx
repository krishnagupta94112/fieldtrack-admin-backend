import React, { useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  Map as GoogleMap,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
const DEFAULT_CENTER = { lat: 12.9716, lng: 77.5946 };

interface PlaceSuggestionItem {
  id: string;
  primaryText: string;
  secondaryText: string;
  prediction: google.maps.places.PlacePrediction;
}

function CircleOverlay({
  lat,
  lng,
  radiusMeters,
  color = '#6366f1',
}: {
  lat: number;
  lng: number;
  radiusMeters: number;
  color?: string;
}) {
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map || !window.google?.maps?.Circle) return;
    if (!circleRef.current) {
      circleRef.current = new window.google.maps.Circle({
        map,
        strokeColor: color,
        strokeOpacity: 0.9,
        strokeWeight: 2,
        fillColor: color,
        fillOpacity: 0.18,
        clickable: false,
      });
    }
    circleRef.current.setCenter({ lat, lng });
    circleRef.current.setRadius(Math.max(20, radiusMeters));
    circleRef.current.setOptions({ strokeColor: color, fillColor: color });
  }, [map, lat, lng, radiusMeters, color]);

  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, []);

  return null;
}

function PlacesSearchBar({
  onSelectPlace,
}: {
  onSelectPlace: (lat: number, lng: number, formattedAddress?: string) => void;
}) {
  const placesLib = useMapsLibrary('places');
  const map = useMap();
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestionItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const placesUnavailableRef = useRef(false);
  const suppressNextFetchRef = useRef(false);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);

  useEffect(() => {
    if (suppressNextFetchRef.current) {
      suppressNextFetchRef.current = false;
      return;
    }
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 2 || !placesLib || placesUnavailableRef.current) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        if (!sessionTokenRef.current && placesLib.AutocompleteSessionToken) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }
        const { suggestions: raw } =
          await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input: trimmed,
            sessionToken: sessionTokenRef.current ?? undefined,
          });
        const parsed: PlaceSuggestionItem[] = [];
        for (let i = 0; i < (raw ?? []).length; i++) {
          const pred = raw[i]?.placePrediction;
          if (!pred) continue;
          parsed.push({
            id: pred.placeId || `${i}`,
            primaryText: pred.mainText?.text || pred.text?.text || 'Location',
            secondaryText: pred.secondaryText?.text || '',
            prediction: pred,
          });
        }
        setSuggestions(parsed);
        setDropdownOpen(true);
      } catch {
        placesUnavailableRef.current = true;
        setSuggestions([]);
        setSearchError('Place search unavailable for this key. Click or drag the map pin directly.');
      } finally {
        setSearching(false);
      }
    }, 320);

    return () => window.clearTimeout(timer);
  }, [query, placesLib]);

  const handleSelectSuggestion = async (item: PlaceSuggestionItem) => {
    setDropdownOpen(false);
    setSuggestions([]);
    setSearching(true);
    try {
      const place = item.prediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      const loc = place.location;
      if (loc) {
        const nextLat = Number(loc.lat().toFixed(6));
        const nextLng = Number(loc.lng().toFixed(6));
        const addr =
          place.formattedAddress ||
          [item.primaryText, item.secondaryText].filter(Boolean).join(', ');
        suppressNextFetchRef.current = true;
        setQuery(addr);
        setDropdownOpen(false);
        setSuggestions([]);
        onSelectPlace(nextLat, nextLng, addr);
        if (map) {
          map.panTo({ lat: nextLat, lng: nextLng });
          if ((map.getZoom() ?? 14) < 15) {
            map.setZoom(16);
          }
        }
      }
      sessionTokenRef.current = null;
    } catch {
      setSearchError('Could not load coordinates for that place. Click directly on the map.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="relative mb-2.5 z-20">
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          data-testid="map-search-location-input"
          aria-label="Search location"
          onFocus={() => {
            if (suggestions.length > 0) setDropdownOpen(true);
          }}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search location (e.g., MG Road, Bengaluru)..."
          className="glass-input w-full rounded-xl pl-10 pr-9 py-2.5 text-sm"
        />
        {searching ? (
          <Loader2 className="w-4 h-4 text-indigo-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
        ) : query ? (
          <button
            type="button"
            aria-label="Clear location search"
            onClick={() => {
              setQuery('');
              setSuggestions([]);
              setDropdownOpen(false);
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {searchError && (
        <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-300">{searchError}</p>
      )}

      {dropdownOpen && suggestions.length > 0 && (
        <ul
          role="listbox"
          data-testid="map-search-suggestions"
          className="absolute left-0 right-0 mt-1.5 rounded-2xl overflow-hidden border border-slate-900/15 dark:border-white/15 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl divide-y divide-slate-900/8 dark:divide-white/8 max-h-52 overflow-y-auto"
        >
          {suggestions.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                data-testid="map-search-suggestion-item"
                onClick={() => handleSelectSuggestion(item)}
                className="w-full text-left px-3.5 py-2.5 hover:bg-indigo-500/12 flex items-start gap-2.5 cursor-pointer transition-colors"
              >
                <MapPin className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {item.primaryText}
                  </div>
                  {item.secondaryText && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.secondaryText}
                    </div>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PickerMapInner({
  lat,
  lng,
  hasValidCoords,
  radiusMeters,
  onPick,
  heightClass,
  testId,
}: {
  lat: number;
  lng: number;
  hasValidCoords: boolean;
  radiusMeters: number;
  onPick: (lat: number, lng: number, address?: string) => void;
  heightClass: string;
  testId?: string;
}) {
  const { theme } = useTheme();
  const status = useApiLoadingStatus();
  const map = useMap();

  useEffect(() => {
    if (!map || !hasValidCoords) return;
    map.panTo({ lat, lng });
  }, [map, lat, lng, hasValidCoords]);

  const effectiveRadius = Math.max(20, Number.isFinite(radiusMeters) ? radiusMeters : 100);

  if (status === APILoadingStatus.AUTH_FAILURE || status === APILoadingStatus.FAILED) {
    return (
      <div
        className={`${heightClass} rounded-2xl border border-slate-900/12 dark:border-white/15 bg-slate-900/5 dark:bg-white/5 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 p-4 text-center`}
      >
        Interactive map unavailable. Enter Latitude and Longitude manually below.
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <PlacesSearchBar onSelectPlace={(nextLat, nextLng, addr) => onPick(nextLat, nextLng, addr)} />

      <div
        data-testid={testId || 'map-pin-picker-container'}
        data-pin-lat={hasValidCoords ? String(lat) : ''}
        data-pin-lng={hasValidCoords ? String(lng) : ''}
        data-circle-radius={String(effectiveRadius)}
        className={`${heightClass} rounded-2xl overflow-hidden border border-slate-900/12 dark:border-white/15 relative`}
      >
        <GoogleMap
          defaultCenter={{ lat, lng }}
          defaultZoom={15}
          mapId="DEMO_MAP_ID"
          colorScheme={theme === 'dark' ? 'DARK' : 'LIGHT'}
          gestureHandling="greedy"
          disableDefaultUI={false}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          onClick={(ev) => {
            const ll = ev.detail?.latLng;
            if (ll) {
              onPick(Number(ll.lat.toFixed(6)), Number(ll.lng.toFixed(6)));
            }
          }}
          className="w-full h-full"
        >
          {hasValidCoords && (
            <>
              <AdvancedMarker
                position={{ lat, lng }}
                draggable
                onDragEnd={(ev) => {
                  const pos = ev.latLng;
                  if (pos) {
                    onPick(Number(pos.lat().toFixed(6)), Number(pos.lng().toFixed(6)));
                  }
                }}
                title="Drag to refine geofence center"
              >
                <div className="w-9 h-9 rounded-full bg-indigo-600 text-white border-2 border-white shadow-xl flex items-center justify-center cursor-grab active:cursor-grabbing">
                  <MapPin className="w-4 h-4" />
                </div>
              </AdvancedMarker>
              <CircleOverlay lat={lat} lng={lng} radiusMeters={effectiveRadius} />
            </>
          )}
        </GoogleMap>

        <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
          <div className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-950/75 text-white backdrop-blur-md">
            Click map or drag pin to set location
          </div>
          <div
            data-testid="map-geofence-badge"
            className="px-2.5 py-1 rounded-full text-[11px] font-mono-tabular font-bold bg-indigo-600/90 text-white backdrop-blur-md"
          >
            Radius: {effectiveRadius}m
          </div>
        </div>
      </div>
    </div>
  );
}

export function MapPinPicker({
  lat,
  lng,
  radiusMeters = 100,
  onChange,
  heightClass = 'h-60',
  testId,
}: {
  lat: number | null;
  lng: number | null;
  radiusMeters?: number;
  onChange: (nextLat: number, nextLng: number, formattedAddress?: string) => void;
  heightClass?: string;
  testId?: string;
}) {
  const hasValidCoords =
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;

  const safeLat = hasValidCoords ? lat : DEFAULT_CENTER.lat;
  const safeLng = hasValidCoords ? lng : DEFAULT_CENTER.lng;

  if (!MAPS_API_KEY) {
    return (
      <div
        className={`${heightClass} rounded-2xl border border-slate-900/12 dark:border-white/15 bg-slate-900/5 dark:bg-white/5 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 px-4 text-center`}
      >
        Map preview requires Google Maps API key. Coordinates can be edited directly below.
      </div>
    );
  }

  return (
    <APIProvider apiKey={MAPS_API_KEY}>
      <PickerMapInner
        lat={safeLat}
        lng={safeLng}
        hasValidCoords={hasValidCoords}
        radiusMeters={radiusMeters}
        onPick={onChange}
        heightClass={heightClass}
        testId={testId}
      />
    </APIProvider>
  );
}

export interface MultiLocationPin {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  active?: boolean;
}

function MultiLocationsMapInner({
  items,
  selectedId,
  onSelect,
}: {
  items: MultiLocationPin[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { theme } = useTheme();
  const map = useMap();
  const selected = items.find((i) => i.id === selectedId) ?? items[0];
  const center = selected ? { lat: selected.lat, lng: selected.lng } : DEFAULT_CENTER;

  useEffect(() => {
    if (!map || !selected) return;
    map.panTo({ lat: selected.lat, lng: selected.lng });
  }, [map, selected?.id]);

  return (
    <GoogleMap
      defaultCenter={center}
      defaultZoom={12}
      mapId="DEMO_MAP_ID"
      colorScheme={theme === 'dark' ? 'DARK' : 'LIGHT'}
      gestureHandling="greedy"
      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
      className="w-full h-full"
    >
      {items.map((loc) => {
        const isSel = loc.id === selectedId;
        return (
          <React.Fragment key={loc.id}>
            <AdvancedMarker
              position={{ lat: loc.lat, lng: loc.lng }}
              onClick={() => onSelect(loc.id)}
              title={loc.name}
            >
              <div
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold shadow-lg border transition-transform cursor-pointer flex items-center gap-1 ${
                  isSel
                    ? 'bg-indigo-600 text-white border-white scale-110'
                    : 'bg-slate-900/90 text-white border-indigo-400/60 hover:scale-105'
                }`}
              >
                <MapPin className="w-3 h-3 shrink-0" />
                <span className="max-w-[140px] truncate">{loc.name}</span>
              </div>
            </AdvancedMarker>
            <CircleOverlay
              lat={loc.lat}
              lng={loc.lng}
              radiusMeters={loc.radiusMeters}
              color={isSel ? '#6366f1' : '#38bdf8'}
            />
          </React.Fragment>
        );
      })}
    </GoogleMap>
  );
}

export function LocationsRadiusMap({
  items,
  selectedId,
  onSelect,
}: {
  items: MultiLocationPin[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (!MAPS_API_KEY) {
    return (
      <div className="h-full min-h-[380px] rounded-2xl flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
        Map view requires Google Maps API key.
      </div>
    );
  }
  return (
    <APIProvider apiKey={MAPS_API_KEY}>
      <MultiLocationsMapInner items={items} selectedId={selectedId} onSelect={onSelect} />
    </APIProvider>
  );
}
