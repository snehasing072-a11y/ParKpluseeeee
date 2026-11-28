import { useMemo, useState } from 'react';
import {
  Ban,
  Bike,
  Car,
  CheckCircle2,
  Clock,
  Lock,
  Navigation,
} from 'lucide-react';
import type { LotSpacesMapResponse, ParkingSpaceSlot, SlotState } from '../types/parking';

interface ParkingSlotGridProps {
  data: LotSpacesMapResponse;
  selectedSpaceId?: number | null;
  onSelectSpace?: (space: ParkingSpaceSlot | null) => void;
  selectedFloorId?: number | null;
  selectedZoneId?: number | null;
  onSelectFloor?: (floorId: number | null) => void;
  onSelectZone?: (zoneId: number | null) => void;
  hideFloorBar?: boolean;
  hideZoneFilter?: boolean;
  ownerMode?: boolean;
  compact?: boolean;
  durationMinutes?: number;
}

const STATE_META: Record<
  SlotState,
  {
    label: string;
    tileClass: string;
    dotClass: string;
    textClass: string;
    shortTag: string;
  }
> = {
  available: {
    label: 'Available',
    tileClass:
      'border-emerald-300 bg-emerald-50/70 text-[#101828] hover:border-emerald-500 hover:bg-emerald-50',
    dotClass: 'bg-[#16A34A]',
    textClass: 'text-[#15803D]',
    shortTag: 'OPEN',
  },
  booked: {
    label: 'Booked',
    tileClass: 'border-red-300 bg-red-50/80 text-red-950 cursor-not-allowed',
    dotClass: 'bg-[#DC2626]',
    textClass: 'text-[#DC2626]',
    shortTag: 'BOOKED',
  },
  locked: {
    label: 'Temporarily Locked',
    tileClass: 'border-yellow-400 bg-yellow-50/90 text-yellow-950 cursor-not-allowed',
    dotClass: 'bg-yellow-400',
    textClass: 'text-yellow-800',
    shortTag: 'LOCKED',
  },
  unavailable: {
    label: 'Unavailable',
    tileClass: 'border-slate-300 bg-slate-100 text-slate-500 cursor-not-allowed',
    dotClass: 'bg-slate-400',
    textClass: 'text-slate-600',
    shortTag: 'OFF',
  },
};

export function ParkingSlotGrid({
  data,
  selectedSpaceId = null,
  onSelectSpace,
  selectedFloorId,
  selectedZoneId,
  onSelectFloor,
  onSelectZone,
  hideFloorBar = false,
  hideZoneFilter = false,
  ownerMode = false,
  compact = false,
  durationMinutes,
}: ParkingSlotGridProps) {
  const [internalFloorFilter, setInternalFloorFilter] = useState<string>('all');
  const [internalZoneFilter, setInternalZoneFilter] = useState<string>('all');

  const isFloorControlled = selectedFloorId !== undefined;
  const isZoneControlled = selectedZoneId !== undefined;

  const floorFilter = isFloorControlled
    ? selectedFloorId !== null
      ? String(selectedFloorId)
      : 'all'
    : internalFloorFilter;

  const zoneFilter = isZoneControlled
    ? selectedZoneId !== null
      ? String(selectedZoneId)
      : 'all'
    : internalZoneFilter;

  function applyFloorChange(nextFloor: string) {
    if (onSelectFloor) {
      onSelectFloor(nextFloor === 'all' ? null : Number(nextFloor));
    }
    if (!isFloorControlled) {
      setInternalFloorFilter(nextFloor);
    }
    if (onSelectZone) {
      onSelectZone(null);
    }
    if (!isZoneControlled) {
      setInternalZoneFilter('all');
    }
  }

  function applyZoneChange(nextZone: string) {
    if (onSelectZone) {
      onSelectZone(nextZone === 'all' ? null : Number(nextZone));
    }
    if (!isZoneControlled) {
      setInternalZoneFilter(nextZone);
    }
  }

  const floorOptions = useMemo(() => {
    const map = new Map<number, { id: number; name: string; available: number; total: number }>();
    for (const sp of data.spaces) {
      if (sp.floor_id !== null && sp.floor_name) {
        const cur = map.get(sp.floor_id) ?? {
          id: sp.floor_id,
          name: sp.floor_name,
          available: 0,
          total: 0,
        };
        cur.total += 1;
        if (sp.slot_state === 'available') cur.available += 1;
        map.set(sp.floor_id, cur);
      }
    }
    return Array.from(map.values());
  }, [data.spaces]);

  const zoneOptions = useMemo(() => {
    const map = new Map<number, { id: number; name: string; floor_id: number | null }>();
    for (const sp of data.spaces) {
      if (
        sp.zone_id !== null &&
        sp.zone_name &&
        (floorFilter === 'all' || String(sp.floor_id) === floorFilter)
      ) {
        map.set(sp.zone_id, { id: sp.zone_id, name: sp.zone_name, floor_id: sp.floor_id });
      }
    }
    return Array.from(map.values());
  }, [data.spaces, floorFilter]);

  const selectedSlot = useMemo(
    () => (selectedSpaceId !== null ? data.spaces.find((sp) => sp.id === selectedSpaceId) ?? null : null),
    [data.spaces, selectedSpaceId],
  );

  const visibleSpaces = useMemo(() => {
    return data.spaces.filter((sp) => {
      if (floorFilter !== 'all' && String(sp.floor_id) !== floorFilter) return false;
      if (zoneFilter !== 'all' && String(sp.zone_id) !== zoneFilter) return false;
      return true;
    });
  }, [data.spaces, floorFilter, zoneFilter]);

  // Group slots into Floor -> Zone -> Row
  const groupedSections = useMemo(() => {
    const sections = new Map<
      string,
      {
        key: string;
        title: string;
        subtitle: string | null;
        rows: Map<string, ParkingSpaceSlot[]>;
      }
    >();

    for (const sp of visibleSpaces) {
      const secKey = `${sp.floor_id ?? 'lot'}-${sp.zone_id ?? 'general'}`;
      const titleParts: string[] = [];
      if (sp.floor_name) titleParts.push(sp.floor_name);
      if (sp.zone_name) titleParts.push(sp.zone_name);
      const secTitle = titleParts.length > 0 ? titleParts.join(' · ') : 'Main Parking Level';

      if (!sections.has(secKey)) {
        sections.set(secKey, {
          key: secKey,
          title: secTitle,
          subtitle: sp.zone_name
            ? `₹${sp.effective_price_per_hour}/hr base`
            : null,
          rows: new Map(),
        });
      }
      const section = sections.get(secKey)!;
      const rowKey = sp.row_label?.trim() || 'Standard Bays';
      if (!section.rows.has(rowKey)) {
        section.rows.set(rowKey, []);
      }
      section.rows.get(rowKey)!.push(sp);
    }

    return Array.from(sections.values()).map((sec) => ({
      ...sec,
      rowEntries: Array.from(sec.rows.entries()),
    }));
  }, [visibleSpaces]);

  const legendCounts = useMemo(() => {
    const counts = { available: 0, booked: 0, locked: 0, unavailable: 0 };
    for (const sp of visibleSpaces) {
      if (sp.slot_state === 'available') counts.available += 1;
      else if (sp.slot_state === 'booked') counts.booked += 1;
      else if (sp.slot_state === 'locked') counts.locked += 1;
      else counts.unavailable += 1;
    }
    return counts;
  }, [visibleSpaces]);

  if (!data.has_numbered_spaces || data.spaces.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      {/* Interactive Floor Selection Bar */}
      {!hideFloorBar && floorOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-600">Select Floor:</span>
          <button
            type="button"
            onClick={() => applyFloorChange('all')}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              floorFilter === 'all'
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 bg-white text-[#101828] hover:border-blue-400'
            }`}
          >
            All Floors ({data.available_count}/{data.total_spaces} open)
          </button>
          {floorOptions.map((fl) => {
            const active = floorFilter === String(fl.id);
            return (
              <button
                key={fl.id}
                type="button"
                onClick={() => applyFloorChange(String(fl.id))}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-[#101828] hover:border-blue-400'
                }`}
              >
                {fl.name} ({fl.available}/{fl.total} open)
              </button>
            );
          })}
        </div>
      )}

      {/* Legend & Zone Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#F5F7FA] px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#101828]">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#16A34A]" aria-hidden="true" />
            Available ({legendCounts.available})
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#101828]">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#DC2626]" aria-hidden="true" />
            Booked ({legendCounts.booked})
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#101828]">
            <span className="h-2.5 w-2.5 rounded-sm bg-yellow-400" aria-hidden="true" />
            Temporarily Locked ({legendCounts.locked})
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-400" aria-hidden="true" />
            Unavailable / Maintenance ({legendCounts.unavailable})
          </span>
          {!ownerMode && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-blue-700">
              <span className="h-2.5 w-2.5 rounded-sm bg-blue-600 ring-2 ring-blue-300" aria-hidden="true" />
              Selected
            </span>
          )}
        </div>

        {!hideZoneFilter && zoneOptions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter spaces by zone"
              value={zoneFilter}
              onChange={(e) => applyZoneChange(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-[#101828]"
            >
              <option value="all">All Zones</option>
              {zoneOptions.map((zn) => (
                <option key={zn.id} value={String(zn.id)}>
                  {zn.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Selected Slot Details & Pricing Summary */}
      {!ownerMode && selectedSlot && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-300 bg-blue-50/80 px-4 py-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-bold text-blue-950">
              Selected Space: <span className="font-mono">{selectedSlot.space_code}</span>
              {selectedSlot.floor_name ? ` · ${selectedSlot.floor_name}` : ''}
              {selectedSlot.zone_name ? ` · ${selectedSlot.zone_name}` : ''}
              {selectedSlot.row_label ? ` (${selectedSlot.row_label})` : ''}
            </p>
            <p className="text-blue-900">
              Vehicle compatibility:{' '}
              <span className="font-semibold capitalize">
                {selectedSlot.vehicle_type === 'both' ? 'Car & Bike' : `${selectedSlot.vehicle_type} only`}
              </span>
              {' · '}Rate: <span className="font-mono font-bold">₹{selectedSlot.effective_price_per_hour}/hr</span>
              {durationMinutes ? (
                <>
                  {' · '}Est. parking charge ({(durationMinutes / 60).toFixed(1)} hr):{' '}
                  <span className="font-mono font-bold">
                    ₹{(selectedSlot.effective_price_per_hour * (durationMinutes / 60)).toFixed(2)}
                  </span>
                </>
              ) : null}
            </p>
          </div>
          {onSelectSpace && (
            <button
              type="button"
              onClick={() => onSelectSpace(null)}
              className="rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
            >
              Deselect {selectedSlot.space_code}
            </button>
          )}
        </div>
      )}

      {/* Entry Drive Aisle Orientation */}
      <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white py-2 text-[11px] font-semibold tracking-wide uppercase text-slate-500">
        <Navigation className="h-3.5 w-3.5 text-[#008C99]" />
        <span>Facility Entry &amp; Main Drive Aisle</span>
      </div>

      {/* Grouped Bay Grid */}
      <div className="space-y-4">
        {groupedSections.map((section) => (
          <div
            key={section.key}
            className="rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#101828]">
                {section.title}
              </h3>
              {section.subtitle && (
                <span className="font-mono text-[11px] font-medium text-slate-500 tabular-nums">
                  {section.subtitle}
                </span>
              )}
            </div>

            <div className="mt-3 space-y-3">
              {section.rowEntries.map(([rowName, rowSlots]) => (
                <div key={rowName} className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-500">{rowName}</p>
                  <div
                    className={`grid gap-2 ${
                      compact
                        ? 'grid-cols-3 sm:grid-cols-5 md:grid-cols-6'
                        : 'grid-cols-3 sm:grid-cols-6 md:grid-cols-8'
                    }`}
                  >
                    {rowSlots.map((slot) => {
                      const meta = STATE_META[slot.slot_state];
                      const isSelected = selectedSpaceId === slot.id;
                      const isInteractive = ownerMode || slot.slot_state === 'available';

                      return (
                        <button
                          key={slot.id}
                          type="button"
                          disabled={!isInteractive}
                          onClick={() => {
                            if (!isInteractive || !onSelectSpace) return;
                            onSelectSpace(isSelected ? null : slot);
                          }}
                          title={
                            slot.active_booking
                              ? `${slot.space_code} · ${slot.active_booking.booking_reference} (${slot.active_booking.status})`
                              : `${slot.space_code} · ${slot.state_reason || meta.label} · ₹${slot.effective_price_per_hour}/hr`
                          }
                          aria-label={`Space ${slot.space_code}, ${meta.label}, ${slot.vehicle_type}, ₹${slot.effective_price_per_hour} per hour`}
                          aria-pressed={isSelected}
                          className={`group relative flex flex-col items-start justify-between rounded-lg border p-2 text-left transition-colors ${
                            isSelected
                              ? 'border-blue-600 bg-blue-600 text-white ring-2 ring-blue-300'
                              : meta.tileClass
                          }`}
                        >
                          <div className="flex w-full items-center justify-between gap-1">
                            <span className="font-mono text-xs font-bold tracking-tight tabular-nums">
                              {slot.space_code}
                            </span>
                            {isSelected ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-white" />
                            ) : slot.slot_state === 'locked' ? (
                              <Clock className="h-3 w-3 shrink-0 text-yellow-700" />
                            ) : slot.slot_state === 'booked' ? (
                              <Lock className="h-3 w-3 shrink-0 text-[#DC2626]" />
                            ) : slot.slot_state === 'unavailable' ? (
                              <Ban className="h-3 w-3 shrink-0 text-slate-400" />
                            ) : (
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`}
                                aria-hidden="true"
                              />
                            )}
                          </div>

                          <div className="mt-1.5 flex w-full items-center justify-between gap-1 text-[10px]">
                            <span
                              className={`inline-flex items-center gap-0.5 font-medium ${
                                isSelected ? 'text-blue-100' : 'text-slate-600'
                              }`}
                            >
                              {slot.vehicle_type === 'bike' ? (
                                <Bike className="h-2.5 w-2.5" />
                              ) : (
                                <Car className="h-2.5 w-2.5" />
                              )}
                              {slot.vehicle_type === 'both' ? 'All' : slot.vehicle_type}
                            </span>
                            <span
                              className={`font-mono font-semibold tabular-nums ${
                                isSelected ? 'text-white' : meta.textClass
                              }`}
                            >
                              ₹{slot.effective_price_per_hour}
                            </span>
                          </div>

                          <div className="mt-1 w-full truncate text-[9px] font-bold tracking-wider uppercase">
                            <span className={isSelected ? 'text-blue-100' : meta.textClass}>
                              {isSelected ? 'SELECTED' : meta.shortTag}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
        {groupedSections.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] px-4 py-5 text-center text-xs text-slate-600">
            <p className="font-semibold text-[#101828]">
              No numbered bays configured in this floor/zone filter.
            </p>
            <p className="mt-1">
              Switch to another zone/floor or proceed using general zone capacity if available.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
