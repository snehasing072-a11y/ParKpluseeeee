import { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Building2,
  ChevronDown,
  ChevronRight,
  DoorOpen,
  Edit3,
  Layers,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  createOwnerFloor,
  createOwnerZone,
  deleteOwnerFloor,
  deleteOwnerZone,
  fetchOwnerFacilityStructure,
  ingestZoneTelemetry,
  toggleOwnerZoneAvailability,
  updateOwnerFacilityEntrances,
  updateOwnerFloor,
  updateOwnerZone,
} from '../api/client';
import type {
  FacilityEntranceGateType,
  FacilityEntranceItem,
  LotZonesExplorerResponse,
  OwnerFacility,
  ParkingFloorDetail,
  ParkingFloorPayload,
  ParkingZoneDetail,
  ParkingZonePayload,
  SupportedVehicles,
  ZoneAvailabilityStatus,
  ZoneTelemetryRecordPayload,
} from '../types/parking';

interface OwnerFloorsZonesPanelProps {
  facilities: OwnerFacility[];
  selectedLotId: number | null;
  onSelectLotId: (lotId: number) => void;
  onStructureChanged?: () => void;
}

const DEFAULT_FLOOR_FORM: ParkingFloorPayload = {
  name: '',
  floor_code: '',
  level_order: 0,
  description: '',
  entrance_gate: '',
  is_active: true,
};

const DEFAULT_ZONE_FORM: ParkingZonePayload = {
  name: '',
  zone_code: '',
  total_capacity: 20,
  bookable_capacity: 15,
  supported_vehicles: 'both',
  price_per_hour_override: null,
  is_active: true,
  availability_status: 'available',
  entrance_name: '',
  exit_name: '',
  walking_distance_m: null,
  opening_time: null,
  closing_time: null,
  is_24_hours: null,
  sensor_external_id: '',
  pms_zone_code: '',
};

const AVAILABILITY_STATUS_LABELS: Record<ZoneAvailabilityStatus, string> = {
  available: 'Available',
  temporarily_unavailable: 'Temporarily Unavailable',
  maintenance: 'Maintenance',
};

export function OwnerFloorsZonesPanel({
  facilities,
  selectedLotId,
  onSelectLotId,
  onStructureChanged,
}: OwnerFloorsZonesPanelProps) {
  const effectiveLotId = selectedLotId ?? facilities[0]?.id ?? null;

  const [structure, setStructure] = useState<LotZonesExplorerResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedFloorIds, setExpandedFloorIds] = useState<Record<number, boolean>>({});

  // Entrances editor
  const [entrancesDraft, setEntrancesDraft] = useState<FacilityEntranceItem[]>([]);
  const [newGateName, setNewGateName] = useState('');
  const [newGateType, setNewGateType] = useState<FacilityEntranceGateType>('entry_exit');
  const [newGateNotes, setNewGateNotes] = useState('');
  const [savingEntrances, setSavingEntrances] = useState(false);

  // Floor Modal
  const [floorModalOpen, setFloorModalOpen] = useState(false);
  const [editingFloor, setEditingFloor] = useState<ParkingFloorDetail | null>(null);
  const [floorForm, setFloorForm] = useState<ParkingFloorPayload>(DEFAULT_FLOOR_FORM);
  const [floorBusy, setFloorBusy] = useState(false);
  const [floorError, setFloorError] = useState<string | null>(null);

  // Zone Modal
  const [zoneModalOpen, setZoneModalOpen] = useState(false);
  const [zoneParentFloor, setZoneParentFloor] = useState<ParkingFloorDetail | null>(null);
  const [editingZone, setEditingZone] = useState<ParkingZoneDetail | null>(null);
  const [zoneForm, setZoneForm] = useState<ParkingZonePayload>(DEFAULT_ZONE_FORM);
  const [zoneBusy, setZoneBusy] = useState(false);
  const [zoneError, setZoneError] = useState<string | null>(null);

  // Zone Telemetry Ingest Modal
  const [telemetryZone, setTelemetryZone] = useState<ParkingZoneDetail | null>(null);
  const [telemetryJson, setTelemetryJson] = useState('');
  const [telemetryBusy, setTelemetryBusy] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  async function loadStructure(lotId: number) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchOwnerFacilityStructure(lotId);
      setStructure(res);
      setEntrancesDraft(res.entrances ?? []);
      setExpandedFloorIds((prev) => {
        const next = { ...prev };
        for (const f of res.floors) {
          if (next[f.id] === undefined) next[f.id] = true;
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load facility floors and zones.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (effectiveLotId) {
      loadStructure(effectiveLotId);
    } else {
      setStructure(null);
    }
  }, [effectiveLotId]);

  function applyUpdatedStructure(res: LotZonesExplorerResponse, message?: string) {
    setStructure(res);
    setEntrancesDraft(res.entrances ?? []);
    if (message) setNotice(message);
    onStructureChanged?.();
  }

  function openNewFloorModal() {
    setEditingFloor(null);
    setFloorForm({
      ...DEFAULT_FLOOR_FORM,
      level_order: structure?.floors.length ?? 0,
    });
    setFloorError(null);
    setFloorModalOpen(true);
  }

  function openEditFloorModal(floor: ParkingFloorDetail) {
    setEditingFloor(floor);
    setFloorForm({
      name: floor.name,
      floor_code: floor.floor_code ?? '',
      level_order: floor.level_order,
      description: floor.description ?? '',
      entrance_gate: floor.entrance_gate ?? '',
      is_active: floor.is_active,
    });
    setFloorError(null);
    setFloorModalOpen(true);
  }

  async function handleSaveFloor(e: React.FormEvent) {
    e.preventDefault();
    if (!effectiveLotId) return;
    setFloorBusy(true);
    setFloorError(null);
    setNotice(null);
    const payload: ParkingFloorPayload = {
      name: floorForm.name.trim(),
      floor_code: floorForm.floor_code?.trim() || null,
      level_order: Number(floorForm.level_order) || 0,
      description: floorForm.description?.trim() || null,
      entrance_gate: floorForm.entrance_gate?.trim() || null,
      is_active: floorForm.is_active,
    };
    try {
      const updated = editingFloor
        ? await updateOwnerFloor(editingFloor.id, payload)
        : await createOwnerFloor(effectiveLotId, payload);
      setFloorModalOpen(false);
      applyUpdatedStructure(
        updated,
        editingFloor ? `Updated floor "${payload.name}".` : `Added floor "${payload.name}".`,
      );
    } catch (err) {
      setFloorError(err instanceof Error ? err.message : 'Unable to save floor.');
    } finally {
      setFloorBusy(false);
    }
  }

  async function handleDeleteFloor(floor: ParkingFloorDetail) {
    setBusyActionId(`del-floor-${floor.id}`);
    setError(null);
    setNotice(null);
    try {
      const updated = await deleteOwnerFloor(floor.id);
      applyUpdatedStructure(updated, `Removed floor "${floor.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete floor.');
    } finally {
      setBusyActionId(null);
    }
  }

  function openNewZoneModal(floor: ParkingFloorDetail) {
    setZoneParentFloor(floor);
    setEditingZone(null);
    const defaultTotal = Math.max(1, Math.min(20, structure?.unallocated_total_capacity ?? 20));
    const defaultBookable = Math.max(
      0,
      Math.min(defaultTotal, structure?.unallocated_bookable_capacity ?? 15),
    );
    setZoneForm({
      ...DEFAULT_ZONE_FORM,
      total_capacity: defaultTotal,
      bookable_capacity: defaultBookable,
      entrance_name: floor.entrance_gate ?? '',
    });
    setZoneError(null);
    setZoneModalOpen(true);
  }

  function openEditZoneModal(floor: ParkingFloorDetail, zone: ParkingZoneDetail) {
    setZoneParentFloor(floor);
    setEditingZone(zone);
    setZoneForm({
      name: zone.name,
      zone_code: zone.zone_code ?? '',
      total_capacity: zone.total_capacity,
      bookable_capacity: zone.bookable_capacity,
      supported_vehicles: (zone.supported_vehicles as SupportedVehicles) || 'both',
      price_per_hour_override: zone.price_per_hour_override,
      is_active: zone.is_active,
      availability_status: (zone.availability_status as ZoneAvailabilityStatus) || 'available',
      entrance_name: zone.entrance_name ?? '',
      exit_name: zone.exit_name ?? '',
      walking_distance_m: zone.walking_distance_m,
      opening_time: zone.opening_time,
      closing_time: zone.closing_time,
      is_24_hours: zone.is_24_hours,
      sensor_external_id: zone.sensor_external_id ?? '',
      pms_zone_code: zone.pms_zone_code ?? '',
    });
    setZoneError(null);
    setZoneModalOpen(true);
  }

  async function handleSaveZone(e: React.FormEvent) {
    e.preventDefault();
    if (!zoneParentFloor) return;
    setZoneBusy(true);
    setZoneError(null);
    setNotice(null);

    const payload: ParkingZonePayload = {
      name: zoneForm.name.trim(),
      zone_code: zoneForm.zone_code?.trim() || null,
      total_capacity: Number(zoneForm.total_capacity) || 1,
      bookable_capacity: Number(zoneForm.bookable_capacity) || 0,
      supported_vehicles: zoneForm.supported_vehicles,
      price_per_hour_override:
        zoneForm.price_per_hour_override !== null &&
        zoneForm.price_per_hour_override !== undefined &&
        String(zoneForm.price_per_hour_override) !== ''
          ? Number(zoneForm.price_per_hour_override)
          : null,
      is_active: zoneForm.is_active,
      availability_status: zoneForm.availability_status,
      entrance_name: zoneForm.entrance_name?.trim() || null,
      exit_name: zoneForm.exit_name?.trim() || null,
      walking_distance_m:
        zoneForm.walking_distance_m !== null &&
        zoneForm.walking_distance_m !== undefined &&
        String(zoneForm.walking_distance_m) !== ''
          ? Number(zoneForm.walking_distance_m)
          : null,
      opening_time: zoneForm.is_24_hours === true ? null : zoneForm.opening_time?.trim() || null,
      closing_time: zoneForm.is_24_hours === true ? null : zoneForm.closing_time?.trim() || null,
      is_24_hours: zoneForm.is_24_hours,
      sensor_external_id: zoneForm.sensor_external_id?.trim() || null,
      pms_zone_code: zoneForm.pms_zone_code?.trim() || null,
    };

    try {
      const updated = editingZone
        ? await updateOwnerZone(editingZone.id, payload)
        : await createOwnerZone(zoneParentFloor.id, payload);
      setZoneModalOpen(false);
      setExpandedFloorIds((prev) => ({ ...prev, [zoneParentFloor.id]: true }));
      applyUpdatedStructure(
        updated,
        editingZone ? `Updated zone "${payload.name}".` : `Added zone "${payload.name}" to ${zoneParentFloor.name}.`,
      );
    } catch (err) {
      setZoneError(err instanceof Error ? err.message : 'Unable to save parking zone.');
    } finally {
      setZoneBusy(false);
    }
  }

  async function handleZoneStatusChange(zone: ParkingZoneDetail, status: ZoneAvailabilityStatus) {
    setBusyActionId(`status-zone-${zone.id}`);
    setError(null);
    setNotice(null);
    try {
      const updated = await toggleOwnerZoneAvailability(zone.id, {
        availability_status: status,
      });
      applyUpdatedStructure(updated, `Updated "${zone.name}" status to ${AVAILABILITY_STATUS_LABELS[status]}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update zone availability status.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleZoneActiveToggle(zone: ParkingZoneDetail) {
    setBusyActionId(`active-zone-${zone.id}`);
    setError(null);
    setNotice(null);
    try {
      const updated = await toggleOwnerZoneAvailability(zone.id, {
        is_active: !zone.is_active,
      });
      applyUpdatedStructure(
        updated,
        `${zone.is_active ? 'Deactivated' : 'Activated'} zone "${zone.name}".`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to toggle zone active state.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleDeleteZone(zone: ParkingZoneDetail) {
    setBusyActionId(`del-zone-${zone.id}`);
    setError(null);
    setNotice(null);
    try {
      const updated = await deleteOwnerZone(zone.id);
      applyUpdatedStructure(updated, `Deleted zone "${zone.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete zone.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleAddEntranceAndSave() {
    if (!effectiveLotId || newGateName.trim().length < 2) return;
    const nextList: FacilityEntranceItem[] = [
      ...entrancesDraft,
      {
        name: newGateName.trim(),
        gate_type: newGateType,
        notes: newGateNotes.trim() || null,
      },
    ];
    setSavingEntrances(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateOwnerFacilityEntrances(effectiveLotId, nextList);
      setNewGateName('');
      setNewGateNotes('');
      applyUpdatedStructure(updated, 'Facility entrances saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save facility entrances.');
    } finally {
      setSavingEntrances(false);
    }
  }

  async function handleRemoveEntrance(index: number) {
    if (!effectiveLotId) return;
    const nextList = entrancesDraft.filter((_, idx) => idx !== index);
    setSavingEntrances(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateOwnerFacilityEntrances(effectiveLotId, nextList);
      applyUpdatedStructure(updated, 'Facility entrance removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove facility entrance.');
    } finally {
      setSavingEntrances(false);
    }
  }

  async function handleSubmitTelemetry(e: React.FormEvent) {
    e.preventDefault();
    if (!telemetryZone || !effectiveLotId) return;
    setTelemetryBusy(true);
    setTelemetryError(null);
    try {
      const parsed = JSON.parse(telemetryJson);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('Provide a non-empty JSON array of telemetry records.');
      }
      const records: ZoneTelemetryRecordPayload[] = parsed.map((row) => ({
        timestamp: String(row.timestamp || ''),
        occupied_slots: Number(row.occupied_slots ?? 0),
        source_type:
          row.source_type === 'pms' || row.source_type === 'historical' ? row.source_type : 'live',
      }));
      const res = await ingestZoneTelemetry(telemetryZone.id, records);
      setTelemetryZone(null);
      setTelemetryJson('');
      await loadStructure(effectiveLotId);
      setNotice(
        `Ingested ${res.records_processed} telemetry observations for "${telemetryZone.name}" (${res.total_zone_telemetry_samples} total zone samples).`,
      );
    } catch (err) {
      setTelemetryError(err instanceof Error ? err.message : 'Invalid telemetry JSON payload.');
    } finally {
      setTelemetryBusy(false);
    }
  }

  if (facilities.length === 0) {
    return (
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center">
        <Building2 className="mx-auto h-8 w-8 text-slate-400" />
        <h2 className="mt-3 text-base font-bold text-[#101828]">Add a facility before configuring floors &amp; zones</h2>
        <p className="mt-1 text-xs text-slate-500">
          Multi-level floor and zone management is optional and configured inside each owned parking facility.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-6">
      {/* Toolbar & Facility Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor="floors-facility-select" className="block text-[11px] font-semibold text-slate-500">
              Managed Parking Facility
            </label>
            <select
              id="floors-facility-select"
              value={effectiveLotId ?? ''}
              onChange={(e) => onSelectLotId(Number(e.target.value))}
              className="mt-1 rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-xs font-semibold text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
            >
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.capacity} cap · {f.bookable_capacity} bookable)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!effectiveLotId || loading}
            onClick={() => effectiveLotId && loadStructure(effectiveLotId)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            disabled={!effectiveLotId}
            onClick={openNewFloorModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
          >
            <Plus className="h-3.5 w-3.5 text-[#00D4E5]" />
            Add Floor / Level
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-cyan-200 bg-cyan-50/70 px-4 py-2.5 text-xs text-[#101828]">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-500 hover:text-[#101828]"
            aria-label="Dismiss notice"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Facility Capacity Allocation Summary */}
      {structure && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs text-slate-500">Allocated Physical Capacity</span>
            <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#101828]">
              {structure.allocated_total_capacity} / {structure.facility_capacity}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
              {structure.unallocated_total_capacity} spaces unallocated
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs text-slate-500">Allocated Bookable Pool</span>
            <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#008C99]">
              {structure.allocated_bookable_capacity} / {structure.facility_bookable_capacity}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
              {structure.unallocated_bookable_capacity} bookable unallocated
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs text-slate-500">Structure Configuration</span>
            <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#101828]">
              {structure.total_floors} floors · {structure.total_zones} zones
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {structure.has_floors_zones
                ? `${structure.active_zones} active bookable zones`
                : 'Using facility-wide general pool'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs text-slate-500">Zone AI Forecast Status</span>
            <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#101828]">
              {structure.ai_insights.has_sufficient_zone_telemetry
                ? 'Active'
                : structure.ai_insights.facility_forecast_source || 'Unknown'}
            </p>
            <p className="mt-1 text-xs text-slate-500 line-clamp-2">
              {structure.ai_insights.summary_message}
            </p>
          </div>
        </div>
      )}

      {/* Facility Entrances / Gates Configuration */}
      {structure && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <DoorOpen className="h-4 w-4 text-[#008C99]" />
              <div>
                <h2 className="text-sm font-bold text-[#101828]">Facility Entrances &amp; Gates</h2>
                <p className="text-xs text-slate-500">
                  Register gates (e.g., Main Gate, Metro Exit Gate) so zones can reference entrance proximity.
                </p>
              </div>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {entrancesDraft.length} configured
            </span>
          </div>

          {entrancesDraft.length > 0 && (
            <div className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-[#F5F7FA]">
              {entrancesDraft.map((gate, idx) => (
                <div
                  key={`${gate.name}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#101828]">{gate.name}</span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="capitalize text-slate-600">{gate.gate_type.replace('_', ' / ')}</span>
                    {gate.notes && (
                      <>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span className="text-slate-500">{gate.notes}</span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={savingEntrances}
                    onClick={() => handleRemoveEntrance(idx)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-[#DC2626] disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-4">
            <input
              type="text"
              value={newGateName}
              onChange={(e) => setNewGateName(e.target.value)}
              placeholder="Gate name (e.g. North Gate)"
              maxLength={100}
              className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-xs text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
            />
            <select
              value={newGateType}
              onChange={(e) => setNewGateType(e.target.value as FacilityEntranceGateType)}
              className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-xs text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
            >
              <option value="entry_exit">Entry &amp; Exit</option>
              <option value="entry">Entry Only</option>
              <option value="exit">Exit Only</option>
            </select>
            <input
              type="text"
              value={newGateNotes}
              onChange={(e) => setNewGateNotes(e.target.value)}
              placeholder="Optional notes (e.g. Near lift)"
              maxLength={200}
              className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-xs text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              disabled={savingEntrances || newGateName.trim().length < 2}
              onClick={handleAddEntranceAndSave}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828] hover:border-[#00B8C8] hover:bg-[#F5F7FA] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5 text-[#008C99]" />
              {savingEntrances ? 'Saving...' : 'Add Entrance'}
            </button>
          </div>
        </div>
      )}

      {/* Floors & Zones Tree */}
      {loading && !structure ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : structure && structure.floors.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center">
          <Layers className="mx-auto h-8 w-8 text-[#008C99]" />
          <h3 className="mt-3 text-base font-bold text-[#101828]">No floors or zones configured</h3>
          <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
            {structure.lot_name} currently operates as a single general-capacity pool ({structure.facility_bookable_capacity} bookable spaces). Add floors such as Ground Floor or Basement P1 to organize parking into zones.
          </p>
          <button
            type="button"
            onClick={openNewFloorModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
          >
            <Plus className="h-3.5 w-3.5 text-[#00D4E5]" />
            Create First Floor
          </button>
        </div>
      ) : structure ? (
        <div className="space-y-4">
          {structure.floors.map((floor) => {
            const expanded = expandedFloorIds[floor.id] ?? true;
            return (
              <div key={floor.id} className="rounded-2xl border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedFloorIds((prev) => ({ ...prev, [floor.id]: !expanded }))
                      }
                      aria-label={expanded ? `Collapse ${floor.name}` : `Expand ${floor.name}`}
                      className="mt-0.5 rounded-md border border-slate-200 bg-[#F5F7FA] p-1 text-slate-600 hover:text-[#101828]"
                    >
                      {expanded ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </button>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <h3 className="text-base font-bold text-[#101828]">{floor.name}</h3>
                        {floor.floor_code && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono font-semibold text-slate-700">
                              {floor.floor_code}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">Level {floor.level_order}</span>
                        <span aria-hidden="true">·</span>
                        <span className={floor.is_active ? 'font-semibold text-[#16A34A]' : 'text-slate-500'}>
                          {floor.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {floor.zones.length} {floor.zones.length === 1 ? 'zone' : 'zones'} ·{' '}
                        <span className="font-mono tabular-nums">
                          {floor.available_bookable_spaces} / {floor.bookable_capacity} bookable
                        </span>{' '}
                        ({floor.total_capacity} total)
                        {floor.entrance_gate ? ` · Gate: ${floor.entrance_gate}` : ''}
                        {floor.description ? ` · ${floor.description}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openNewZoneModal(floor)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#101828] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D2939]"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#00D4E5]" />
                      Add Zone
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditFloorModal(floor)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busyActionId === `del-floor-${floor.id}`}
                      onClick={() => handleDeleteFloor(floor)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-[#DC2626] disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div>
                    {floor.zones.length === 0 ? (
                      <div className="px-6 py-8 text-center text-xs text-slate-500">
                        No parking zones configured on {floor.name}. Add a zone (e.g., Zone A) to allocate spaces on this floor.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-[#F5F7FA] font-semibold text-slate-600">
                              <th className="px-5 py-2.5">Zone &amp; Access</th>
                              <th className="px-4 py-2.5">Vehicles &amp; Hours</th>
                              <th className="px-4 py-2.5 text-right">Confirmed Capacity</th>
                              <th className="px-4 py-2.5 text-right">Rate</th>
                              <th className="px-4 py-2.5">AI Forecast</th>
                              <th className="px-4 py-2.5">Availability State</th>
                              <th className="px-5 py-2.5 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {floor.zones.map((zone) => (
                              <tr key={zone.id} className="hover:bg-[#F5F7FA]/70">
                                <td className="px-5 py-3">
                                  <p className="font-semibold text-[#101828]">
                                    {zone.name}
                                    {zone.zone_code ? ` (${zone.zone_code})` : ''}
                                  </p>
                                  <p className="mt-0.5 text-slate-500">
                                    {zone.entrance_name ? `Entry: ${zone.entrance_name}` : 'Main facility entry'}
                                    {zone.exit_name ? ` · Exit: ${zone.exit_name}` : ''}
                                    {zone.walking_distance_m !== null
                                      ? ` · ${zone.walking_distance_m}m walk`
                                      : ''}
                                  </p>
                                  {(zone.sensor_external_id || zone.pms_zone_code) && (
                                    <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                                      {zone.sensor_external_id ? `Sensor ${zone.sensor_external_id}` : ''}
                                      {zone.sensor_external_id && zone.pms_zone_code ? ' · ' : ''}
                                      {zone.pms_zone_code ? `PMS ${zone.pms_zone_code}` : ''}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-slate-600">
                                  <p className="font-medium capitalize text-[#101828]">
                                    {zone.supported_vehicles === 'both'
                                      ? 'Car & Bike'
                                      : zone.supported_vehicles}
                                  </p>
                                  <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                                    {zone.effective_is_24_hours
                                      ? '24 Hours'
                                      : `${zone.effective_opening_time}–${zone.effective_closing_time}`}
                                  </p>
                                </td>
                                <td className="px-4 py-3 text-right font-mono tabular-nums">
                                  <p className="font-bold text-[#008C99]">
                                    {zone.available_bookable_spaces} / {zone.bookable_capacity}
                                  </p>
                                  <p className="text-[11px] text-slate-500">
                                    {zone.total_capacity} total · {zone.active_reservations_count} active
                                  </p>
                                </td>
                                <td className="px-4 py-3 text-right font-mono tabular-nums">
                                  <p className="font-semibold text-[#101828]">
                                    ₹{zone.effective_price_per_hour}/hr
                                  </p>
                                  <p className="text-[11px] text-slate-500">
                                    {zone.price_per_hour_override !== null ? 'Zone override' : 'Facility rate'}
                                  </p>
                                </td>
                                <td className="px-4 py-3">
                                  {zone.forecast.predicted_occupancy_rate !== null ? (
                                    <div>
                                      <p className="font-mono font-semibold text-[#101828] tabular-nums">
                                        {Math.round(zone.forecast.predicted_occupancy_rate * 100)}% est. occ
                                      </p>
                                      <p className="text-[11px] text-slate-500 tabular-nums">
                                        {zone.forecast.availability_source} ({zone.forecast.sample_count} pts)
                                      </p>
                                    </div>
                                  ) : (
                                    <div>
                                      <p className="font-semibold text-slate-600">Unknown</p>
                                      <p className="text-[11px] text-slate-400">
                                        {zone.forecast.data_label}
                                      </p>
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <div className="flex flex-col gap-1.5">
                                    <select
                                      aria-label={`Availability status for ${zone.name}`}
                                      value={zone.availability_status}
                                      disabled={busyActionId === `status-zone-${zone.id}`}
                                      onChange={(e) =>
                                        handleZoneStatusChange(
                                          zone,
                                          e.target.value as ZoneAvailabilityStatus,
                                        )
                                      }
                                      className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#101828]"
                                    >
                                      <option value="available">Available</option>
                                      <option value="temporarily_unavailable">
                                        Temporarily Unavailable
                                      </option>
                                      <option value="maintenance">Maintenance</option>
                                    </select>
                                    <button
                                      type="button"
                                      disabled={busyActionId === `active-zone-${zone.id}`}
                                      onClick={() => handleZoneActiveToggle(zone)}
                                      className={`text-left text-[11px] font-semibold ${
                                        zone.is_active ? 'text-[#16A34A]' : 'text-slate-500'
                                      }`}
                                    >
                                      {zone.is_active ? 'Active · Click to pause' : 'Paused · Click to enable'}
                                    </button>
                                  </div>
                                </td>
                                <td className="px-5 py-3 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setTelemetryZone(zone);
                                        setTelemetryJson('');
                                        setTelemetryError(null);
                                      }}
                                      title="Ingest sensor or PMS occupancy observations"
                                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-[#F5F7FA]"
                                    >
                                      <Activity className="h-3 w-3 text-[#008C99]" />
                                      Telemetry
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditZoneModal(floor, zone)}
                                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                                    >
                                      <Edit3 className="h-3 w-3" />
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyActionId === `del-zone-${zone.id}`}
                                      onClick={() => handleDeleteZone(zone)}
                                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-[#DC2626] disabled:opacity-50"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      Delete
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Floor Add / Edit Modal */}
      {floorModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="floor-modal-title"
        >
          <form
            onSubmit={handleSaveFloor}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#008C99]">Facility Floor Configuration</p>
                <h2 id="floor-modal-title" className="mt-1 text-lg font-bold text-[#101828]">
                  {editingFloor ? `Edit ${editingFloor.name}` : 'Add Parking Floor / Level'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setFloorModalOpen(false)}
                aria-label="Close floor modal"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="floor-name" className="block font-semibold text-slate-700">
                    Floor Name *
                  </label>
                  <input
                    id="floor-name"
                    required
                    minLength={2}
                    maxLength={120}
                    value={floorForm.name}
                    onChange={(e) => setFloorForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Basement P1"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="floor-code" className="block font-semibold text-slate-700">
                    Code
                  </label>
                  <input
                    id="floor-code"
                    maxLength={32}
                    value={floorForm.floor_code ?? ''}
                    onChange={(e) => setFloorForm((p) => ({ ...p, floor_code: e.target.value }))}
                    placeholder="e.g. B1"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono uppercase text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="floor-order" className="block font-semibold text-slate-700">
                    Level Order (-20 to 50)
                  </label>
                  <input
                    id="floor-order"
                    type="number"
                    min={-20}
                    max={50}
                    value={floorForm.level_order}
                    onChange={(e) =>
                      setFloorForm((p) => ({ ...p, level_order: Number(e.target.value) || 0 }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="floor-gate" className="block font-semibold text-slate-700">
                    Entrance Gate
                  </label>
                  <input
                    id="floor-gate"
                    maxLength={120}
                    value={floorForm.entrance_gate ?? ''}
                    onChange={(e) => setFloorForm((p) => ({ ...p, entrance_gate: e.target.value }))}
                    placeholder="e.g. Ramp Gate North"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="floor-desc" className="block font-semibold text-slate-700">
                  Description / Notes
                </label>
                <input
                  id="floor-desc"
                  maxLength={255}
                  value={floorForm.description ?? ''}
                  onChange={(e) => setFloorForm((p) => ({ ...p, description: e.target.value }))}
                  placeholder="e.g. Direct elevator access to Mall Atrium"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={floorForm.is_active}
                  onChange={(e) => setFloorForm((p) => ({ ...p, is_active: e.target.checked }))}
                  className="h-4 w-4 rounded border-slate-300"
                />
                Floor is active and open for reservations
              </label>
            </div>

            {floorError && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{floorError}</span>
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2.5 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setFloorModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={floorBusy}
                className="rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939] disabled:opacity-50"
              >
                {floorBusy ? 'Saving...' : editingFloor ? 'Save Floor' : 'Create Floor'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Zone Add / Edit Modal */}
      {zoneModalOpen && zoneParentFloor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="zone-modal-title"
        >
          <form
            onSubmit={handleSaveZone}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#008C99]">
                  {zoneParentFloor.name} · Zone Configuration
                </p>
                <h2 id="zone-modal-title" className="mt-1 text-lg font-bold text-[#101828]">
                  {editingZone ? `Edit ${editingZone.name}` : `Add Zone to ${zoneParentFloor.name}`}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setZoneModalOpen(false)}
                aria-label="Close zone modal"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="zone-name" className="block font-semibold text-slate-700">
                    Zone Name *
                  </label>
                  <input
                    id="zone-name"
                    required
                    minLength={2}
                    maxLength={120}
                    value={zoneForm.name}
                    onChange={(e) => setZoneForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Zone A — Lift Bay"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="zone-code" className="block font-semibold text-slate-700">
                    Zone Code
                  </label>
                  <input
                    id="zone-code"
                    maxLength={32}
                    value={zoneForm.zone_code ?? ''}
                    onChange={(e) => setZoneForm((p) => ({ ...p, zone_code: e.target.value }))}
                    placeholder="e.g. P1-A"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono uppercase text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label htmlFor="zone-total" className="block font-semibold text-slate-700">
                    Total Capacity *
                  </label>
                  <input
                    id="zone-total"
                    type="number"
                    required
                    min={1}
                    max={10000}
                    value={zoneForm.total_capacity}
                    onChange={(e) =>
                      setZoneForm((p) => ({ ...p, total_capacity: Number(e.target.value) || 1 }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="zone-bookable" className="block font-semibold text-slate-700">
                    Bookable Capacity *
                  </label>
                  <input
                    id="zone-bookable"
                    type="number"
                    required
                    min={0}
                    max={10000}
                    value={zoneForm.bookable_capacity}
                    onChange={(e) =>
                      setZoneForm((p) => ({ ...p, bookable_capacity: Number(e.target.value) || 0 }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="zone-vehicles" className="block font-semibold text-slate-700">
                    Supported Vehicles
                  </label>
                  <select
                    id="zone-vehicles"
                    value={zoneForm.supported_vehicles}
                    onChange={(e) =>
                      setZoneForm((p) => ({
                        ...p,
                        supported_vehicles: e.target.value as SupportedVehicles,
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  >
                    <option value="both">Car &amp; Bike</option>
                    <option value="car">Car Only</option>
                    <option value="bike">Bike Only</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="zone-price" className="block font-semibold text-slate-700">
                    Rate Override (₹/hr)
                  </label>
                  <input
                    id="zone-price"
                    type="number"
                    step="0.5"
                    min={0}
                    max={5000}
                    value={zoneForm.price_per_hour_override ?? ''}
                    onChange={(e) =>
                      setZoneForm((p) => ({
                        ...p,
                        price_per_hour_override: e.target.value === '' ? null : Number(e.target.value),
                      }))
                    }
                    placeholder="Facility rate"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="zone-entry" className="block font-semibold text-slate-700">
                    Entrance Name
                  </label>
                  <input
                    id="zone-entry"
                    maxLength={120}
                    value={zoneForm.entrance_name ?? ''}
                    onChange={(e) => setZoneForm((p) => ({ ...p, entrance_name: e.target.value }))}
                    placeholder="e.g. North Gate"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  />
                </div>
                <div>
                  <label htmlFor="zone-exit" className="block font-semibold text-slate-700">
                    Exit Name
                  </label>
                  <input
                    id="zone-exit"
                    maxLength={120}
                    value={zoneForm.exit_name ?? ''}
                    onChange={(e) => setZoneForm((p) => ({ ...p, exit_name: e.target.value }))}
                    placeholder="e.g. East Ramp"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  />
                </div>
                <div>
                  <label htmlFor="zone-walk" className="block font-semibold text-slate-700">
                    Walk Distance (m)
                  </label>
                  <input
                    id="zone-walk"
                    type="number"
                    min={0}
                    max={2000}
                    value={zoneForm.walking_distance_m ?? ''}
                    onChange={(e) =>
                      setZoneForm((p) => ({
                        ...p,
                        walking_distance_m: e.target.value === '' ? null : Number(e.target.value),
                      }))
                    }
                    placeholder="e.g. 35"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="zone-status" className="block font-semibold text-slate-700">
                    Availability Status
                  </label>
                  <select
                    id="zone-status"
                    value={zoneForm.availability_status}
                    onChange={(e) =>
                      setZoneForm((p) => ({
                        ...p,
                        availability_status: e.target.value as ZoneAvailabilityStatus,
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  >
                    <option value="available">Available</option>
                    <option value="temporarily_unavailable">Temporarily Unavailable</option>
                    <option value="maintenance">Maintenance</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="zone-open" className="block font-semibold text-slate-700">
                    Open Override (HH:MM)
                  </label>
                  <input
                    id="zone-open"
                    type="time"
                    disabled={zoneForm.is_24_hours === true}
                    value={zoneForm.opening_time ?? ''}
                    onChange={(e) =>
                      setZoneForm((p) => ({ ...p, opening_time: e.target.value || null }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828] disabled:opacity-50"
                  />
                </div>
                <div>
                  <label htmlFor="zone-close" className="block font-semibold text-slate-700">
                    Close Override (HH:MM)
                  </label>
                  <input
                    id="zone-close"
                    type="time"
                    disabled={zoneForm.is_24_hours === true}
                    value={zoneForm.closing_time ?? ''}
                    onChange={(e) =>
                      setZoneForm((p) => ({ ...p, closing_time: e.target.value || null }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828] disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="zone-sensor" className="block font-semibold text-slate-700">
                    External Sensor ID (Optional)
                  </label>
                  <input
                    id="zone-sensor"
                    maxLength={100}
                    value={zoneForm.sensor_external_id ?? ''}
                    onChange={(e) =>
                      setZoneForm((p) => ({ ...p, sensor_external_id: e.target.value }))
                    }
                    placeholder="e.g. LOOP-P1-A"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828]"
                  />
                </div>
                <div>
                  <label htmlFor="zone-pms" className="block font-semibold text-slate-700">
                    PMS Zone Code (Optional)
                  </label>
                  <input
                    id="zone-pms"
                    maxLength={100}
                    value={zoneForm.pms_zone_code ?? ''}
                    onChange={(e) => setZoneForm((p) => ({ ...p, pms_zone_code: e.target.value }))}
                    placeholder="e.g. PMS-B1A"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1">
                <label className="flex items-center gap-2 font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={zoneForm.is_active}
                    onChange={(e) => setZoneForm((p) => ({ ...p, is_active: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Zone active
                </label>
                <label className="flex items-center gap-2 font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={zoneForm.is_24_hours === true}
                    onChange={(e) =>
                      setZoneForm((p) => ({
                        ...p,
                        is_24_hours: e.target.checked ? true : null,
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Force 24 Hours for this zone
                </label>
              </div>
            </div>

            {zoneError && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{zoneError}</span>
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2.5 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setZoneModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={zoneBusy}
                className="rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939] disabled:opacity-50"
              >
                {zoneBusy ? 'Saving...' : editingZone ? 'Save Zone' : 'Create Zone'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Zone Telemetry Ingest Modal */}
      {telemetryZone && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="telemetry-modal-title"
        >
          <form
            onSubmit={handleSubmitTelemetry}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#008C99]">
                  Zone Sensor / PMS Telemetry Ingestion
                </p>
                <h2 id="telemetry-modal-title" className="mt-1 text-lg font-bold text-[#101828]">
                  {telemetryZone.name} ({telemetryZone.forecast.sample_count} samples stored)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setTelemetryZone(null)}
                aria-label="Close telemetry modal"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              AI zone-level forecasts stay <strong className="text-[#101828]">Unknown</strong> until at least 48 real sensor, PMS, or historical observations are ingested for this zone.
            </p>

            <div className="mt-3">
              <label htmlFor="telemetry-json-input" className="block text-xs font-semibold text-slate-700">
                Telemetry JSON Records
              </label>
              <textarea
                id="telemetry-json-input"
                rows={6}
                required
                value={telemetryJson}
                onChange={(e) => setTelemetryJson(e.target.value)}
                placeholder={`[{"timestamp": "2026-11-28T10:00:00", "occupied_slots": 8, "source_type": "live"}]`}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] p-3 font-mono text-xs text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
              />
            </div>

            {telemetryError && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{telemetryError}</span>
              </div>
            )}

            <div className="mt-4 flex justify-end gap-2.5 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setTelemetryZone(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={telemetryBusy}
                className="rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939] disabled:opacity-50"
              >
                {telemetryBusy ? 'Ingesting...' : 'Ingest Records'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
