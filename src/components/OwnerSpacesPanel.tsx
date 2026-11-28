import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Grid3X3,
  Layers,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  bulkCreateOwnerSpaces,
  createOwnerSpace,
  deleteOwnerSpace,
  fetchOwnerFacilitySpaces,
  fetchOwnerFacilityStructure,
  updateOwnerSpace,
  updateOwnerSpaceStatus,
} from '../api/client';
import type {
  LotSpacesMapResponse,
  LotZonesExplorerResponse,
  OwnerFacility,
  ParkingSpaceBulkPayload,
  ParkingSpacePayload,
  ParkingSpaceSlot,
  SpaceAvailabilityStatus,
  SupportedVehicles,
} from '../types/parking';
import { ParkingSlotGrid } from './ParkingSlotGrid';

interface OwnerSpacesPanelProps {
  facilities: OwnerFacility[];
  selectedLotId: number | null;
  onSelectLotId: (lotId: number) => void;
  onSpacesChanged?: () => void;
}

const DEFAULT_SINGLE_FORM: ParkingSpacePayload = {
  floor_id: null,
  zone_id: null,
  space_code: '',
  row_label: '',
  display_order: 0,
  vehicle_type: 'both',
  price_per_hour_override: null,
  is_active: true,
  availability_status: 'available',
};

const DEFAULT_BULK_FORM: ParkingSpaceBulkPayload = {
  floor_id: null,
  zone_id: null,
  prefix: 'A',
  start_number: 1,
  count: 8,
  pad_width: 2,
  row_label: 'Row A',
  vehicle_type: 'both',
  price_per_hour_override: null,
  is_active: true,
  availability_status: 'available',
};

export function OwnerSpacesPanel({
  facilities,
  selectedLotId,
  onSelectLotId,
  onSpacesChanged,
}: OwnerSpacesPanelProps) {
  const effectiveLotId = selectedLotId ?? facilities[0]?.id ?? null;

  const [spacesMap, setSpacesMap] = useState<LotSpacesMapResponse | null>(null);
  const [structure, setStructure] = useState<LotZonesExplorerResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busySpaceId, setBusySpaceId] = useState<number | null>(null);
  const [focusedSpace, setFocusedSpace] = useState<ParkingSpaceSlot | null>(null);

  // Single space add/edit modal
  const [singleOpen, setSingleOpen] = useState(false);
  const [editingSpace, setEditingSpace] = useState<ParkingSpaceSlot | null>(null);
  const [singleForm, setSingleForm] = useState<ParkingSpacePayload>(DEFAULT_SINGLE_FORM);
  const [singleBusy, setSingleBusy] = useState(false);
  const [singleError, setSingleError] = useState<string | null>(null);

  // Bulk generator modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState<ParkingSpaceBulkPayload>(DEFAULT_BULK_FORM);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  async function loadAll(lotId: number) {
    setLoading(true);
    setError(null);
    try {
      const [spRes, stRes] = await Promise.all([
        fetchOwnerFacilitySpaces(lotId),
        fetchOwnerFacilityStructure(lotId).catch(() => null),
      ]);
      setSpacesMap(spRes);
      if (stRes) setStructure(stRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load numbered parking spaces.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (effectiveLotId) {
      setFocusedSpace(null);
      loadAll(effectiveLotId);
    } else {
      setSpacesMap(null);
      setStructure(null);
    }
  }, [effectiveLotId]);

  const floorList = structure?.floors ?? [];

  const availableZonesForSingle = useMemo(() => {
    if (!singleForm.floor_id) return floorList.flatMap((fl) => fl.zones);
    return floorList.find((fl) => fl.id === singleForm.floor_id)?.zones ?? [];
  }, [floorList, singleForm.floor_id]);

  const availableZonesForBulk = useMemo(() => {
    if (!bulkForm.floor_id) return floorList.flatMap((fl) => fl.zones);
    return floorList.find((fl) => fl.id === bulkForm.floor_id)?.zones ?? [];
  }, [floorList, bulkForm.floor_id]);

  function openAddSingleModal() {
    setEditingSpace(null);
    const nextOrder = spacesMap ? spacesMap.total_spaces + 1 : 1;
    setSingleForm({
      ...DEFAULT_SINGLE_FORM,
      display_order: nextOrder,
    });
    setSingleError(null);
    setSingleOpen(true);
  }

  function openEditSingleModal(sp: ParkingSpaceSlot) {
    setEditingSpace(sp);
    setSingleForm({
      floor_id: sp.floor_id,
      zone_id: sp.zone_id,
      space_code: sp.space_code,
      row_label: sp.row_label ?? '',
      display_order: sp.display_order,
      vehicle_type: sp.vehicle_type,
      price_per_hour_override: sp.price_per_hour_override,
      is_active: sp.is_active,
      availability_status: sp.availability_status,
    });
    setSingleError(null);
    setSingleOpen(true);
  }

  async function handleSingleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!effectiveLotId) return;
    setSingleBusy(true);
    setSingleError(null);
    try {
      const payload: ParkingSpacePayload = {
        ...singleForm,
        space_code: singleForm.space_code.trim().toUpperCase(),
        row_label: singleForm.row_label?.trim() || null,
      };
      const updated = editingSpace
        ? await updateOwnerSpace(editingSpace.id, payload)
        : await createOwnerSpace(effectiveLotId, payload);
      setSpacesMap(updated);
      setSingleOpen(false);
      setNotice(
        editingSpace
          ? `Updated parking space ${payload.space_code}.`
          : `Created parking space ${payload.space_code}.`,
      );
      onSpacesChanged?.();
    } catch (err) {
      setSingleError(err instanceof Error ? err.message : 'Unable to save parking space.');
    } finally {
      setSingleBusy(false);
    }
  }

  async function handleBulkSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!effectiveLotId) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const payload: ParkingSpaceBulkPayload = {
        ...bulkForm,
        prefix: bulkForm.prefix.trim().toUpperCase(),
        row_label: bulkForm.row_label?.trim() || `Row ${bulkForm.prefix.trim().toUpperCase()}`,
      };
      const updated = await bulkCreateOwnerSpaces(effectiveLotId, payload);
      setSpacesMap(updated);
      setBulkOpen(false);
      setNotice(`Generated ${payload.count} numbered bays (${payload.prefix}...).`);
      onSpacesChanged?.();
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Unable to generate parking bays.');
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleQuickStatusChange(
    sp: ParkingSpaceSlot,
    nextStatus: SpaceAvailabilityStatus,
  ) {
    setBusySpaceId(sp.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateOwnerSpaceStatus(sp.id, {
        availability_status: nextStatus,
        is_active: true,
      });
      setSpacesMap(updated);
      const refreshed = updated.spaces.find((x) => x.id === sp.id) ?? null;
      if (focusedSpace?.id === sp.id) setFocusedSpace(refreshed);
      setNotice(`Space ${sp.space_code} marked ${nextStatus}.`);
      onSpacesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update space status.');
    } finally {
      setBusySpaceId(null);
    }
  }

  async function handleDeleteSpace(sp: ParkingSpaceSlot) {
    setBusySpaceId(sp.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await deleteOwnerSpace(sp.id);
      setSpacesMap(updated);
      if (focusedSpace?.id === sp.id) setFocusedSpace(null);
      setNotice(`Deleted space ${sp.space_code}.`);
      onSpacesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete parking space.');
    } finally {
      setBusySpaceId(null);
    }
  }

  if (facilities.length === 0) {
    return (
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center">
        <Grid3X3 className="mx-auto h-8 w-8 text-slate-400" />
        <h2 className="mt-3 text-base font-bold text-[#101828]">Add a parking facility first</h2>
        <p className="mt-1 text-xs text-slate-500">
          Create a parking facility under the Facilities tab before configuring numbered parking bays.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-6">
      {/* Facility Selector + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-6 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="owner-spaces-lot" className="text-xs font-semibold text-slate-600">
            Select Facility
          </label>
          <select
            id="owner-spaces-lot"
            value={effectiveLotId ?? ''}
            onChange={(e) => onSelectLotId(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-xs font-semibold text-[#101828]"
          >
            {facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({f.capacity} cap)
              </option>
            ))}
          </select>
          {effectiveLotId && (
            <button
              type="button"
              onClick={() => loadAll(effectiveLotId)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setBulkError(null);
              setBulkOpen(true);
            }}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#101828] hover:border-[#00B8C8] hover:bg-[#F5F7FA]"
          >
            <Layers className="h-3.5 w-3.5 text-[#008C99]" />
            Bulk Generate Bays
          </button>
          <button
            type="button"
            onClick={openAddSingleModal}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#101828] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
          >
            <Plus className="h-3.5 w-3.5 text-[#00D4E5]" />
            Add Numbered Space
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPI Summary & Parking Utilization */}
      {spacesMap && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Configured Spaces</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#101828]">
                {spacesMap.total_spaces} / {spacesMap.facility_capacity}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Available</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#16A34A]">
                {spacesMap.available_count}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Booked</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#DC2626]">
                {spacesMap.booked_count}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Locked (Hold)</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#D97706]">
                {spacesMap.locked_count}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Unavailable</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-600">
                {spacesMap.unavailable_count}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4">
              <p className="text-xs text-slate-500">Bay Utilization</p>
              {(() => {
                const activeBays = Math.max(0, spacesMap.total_spaces - spacesMap.unavailable_count);
                const occupiedBays = spacesMap.booked_count + spacesMap.locked_count;
                const utilPct = activeBays > 0 ? Math.round((occupiedBays / activeBays) * 100) : 0;
                return (
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#008C99]">
                    {utilPct}%
                  </p>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Visual Layout Map */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#101828]">Visual Slot Map &amp; Live Occupancy</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Facilities with no numbered bays preserve general/zone-capacity reservations automatically without fake slots.
            </p>
          </div>
        </div>

        {loading && !spacesMap ? (
          <div className="h-40 animate-pulse rounded-xl bg-slate-100" />
        ) : !spacesMap || !spacesMap.has_numbered_spaces ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-[#F5F7FA] px-6 py-10 text-center">
            <Grid3X3 className="mx-auto h-8 w-8 text-[#008C99]" />
            <h3 className="mt-3 text-sm font-bold text-[#101828]">
              No numbered parking bays configured yet
            </h3>
            <p className="mx-auto mt-1 max-w-md text-xs text-slate-600">
              This facility currently uses general-capacity / zone-capacity booking. Use &ldquo;Bulk Generate Bays&rdquo; or &ldquo;Add Numbered Space&rdquo; to enable visual bay selection for drivers.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <ParkingSlotGrid
              data={spacesMap}
              selectedSpaceId={focusedSpace?.id ?? null}
              onSelectSpace={setFocusedSpace}
              ownerMode
            />

            {focusedSpace && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-cyan-200 bg-cyan-50/70 px-4 py-3 text-xs">
                <div>
                  <p className="font-bold text-[#101828]">
                    Selected Bay: <span className="font-mono">{focusedSpace.space_code}</span> ·{' '}
                    <span className="capitalize">{focusedSpace.slot_state}</span>
                  </p>
                  <p className="mt-0.5 text-slate-600">
                    {focusedSpace.floor_name ? `${focusedSpace.floor_name}` : 'Facility-wide'}
                    {focusedSpace.zone_name ? ` · ${focusedSpace.zone_name}` : ''}
                    {focusedSpace.active_booking
                      ? ` · Active Booking ${focusedSpace.active_booking.booking_reference} (${focusedSpace.active_booking.status})`
                      : ` · ${focusedSpace.state_reason || ''}`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(['available', 'maintenance', 'unavailable'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={busySpaceId === focusedSpace.id || focusedSpace.availability_status === st}
                      onClick={() => handleQuickStatusChange(focusedSpace, st)}
                      className={`rounded-lg border px-2.5 py-1.5 font-semibold capitalize transition-colors ${
                        focusedSpace.availability_status === st
                          ? 'border-[#101828] bg-[#101828] text-white'
                          : 'border-slate-200 bg-white text-[#101828] hover:bg-[#F5F7FA]'
                      } disabled:opacity-50`}
                    >
                      Mark {st}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => openEditSingleModal(focusedSpace)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                  >
                    <Edit3 className="h-3 w-3" />
                    Edit
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Numbered Spaces Table */}
      {spacesMap && spacesMap.spaces.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-6 py-4">
            <h3 className="text-base font-bold text-[#101828]">Configured Bays &amp; Reservation Monitor</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-[#F5F7FA] font-semibold text-slate-600">
                  <th className="px-6 py-3">Bay</th>
                  <th className="px-4 py-3">Floor / Zone / Row</th>
                  <th className="px-4 py-3">Vehicle &amp; Rate</th>
                  <th className="px-4 py-3">Live State</th>
                  <th className="px-4 py-3">Active / Next Booking</th>
                  <th className="px-6 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {spacesMap.spaces.map((sp) => (
                  <tr key={sp.id} className="hover:bg-[#F5F7FA]/70">
                    <td className="px-6 py-3 font-mono font-bold text-[#101828]">{sp.space_code}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {sp.floor_name || 'Unassigned Floor'}
                      {sp.zone_name ? ` · ${sp.zone_name}` : ''}
                      {sp.row_label ? ` (${sp.row_label})` : ''}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-700">
                      <span className="capitalize">{sp.vehicle_type}</span> · ₹{sp.effective_price_per_hour}/hr
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Availability status for ${sp.space_code}`}
                        disabled={busySpaceId === sp.id}
                        value={sp.availability_status}
                        onChange={(e) =>
                          handleQuickStatusChange(sp, e.target.value as SpaceAvailabilityStatus)
                        }
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold capitalize text-[#101828]"
                      >
                        <option value="available">Available</option>
                        <option value="maintenance">Maintenance</option>
                        <option value="unavailable">Unavailable</option>
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      {sp.active_booking ? (
                        <div>
                          <p className="font-mono font-semibold text-[#101828]">
                            {sp.active_booking.booking_reference}
                          </p>
                          <p className="text-[11px] capitalize text-slate-500">
                            {sp.active_booking.status.replace('_', ' ')} · {sp.active_booking.vehicle_type}
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-400">No active reservation</span>
                      )}
                    </td>
                    <td className="px-6 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditSingleModal(sp)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                        >
                          <Edit3 className="h-3 w-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busySpaceId === sp.id}
                          onClick={() => handleDeleteSpace(sp)}
                          className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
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
        </div>
      )}

      {/* Single Space Add/Edit Modal */}
      {singleOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-base font-bold text-[#101828]">
                  {editingSpace ? `Edit Space ${editingSpace.space_code}` : 'Add Numbered Parking Space'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Assign bay code, floor, zone, vehicle compatibility, and optional rate override.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSingleOpen(false)}
                aria-label="Close modal"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSingleSubmit} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700">Space Code</label>
                  <input
                    required
                    maxLength={32}
                    value={singleForm.space_code}
                    onChange={(e) =>
                      setSingleForm((prev) => ({ ...prev, space_code: e.target.value.toUpperCase() }))
                    }
                    placeholder="e.g. B1-A01"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono font-semibold text-[#101828]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Row Label</label>
                  <input
                    maxLength={32}
                    value={singleForm.row_label ?? ''}
                    onChange={(e) => setSingleForm((prev) => ({ ...prev, row_label: e.target.value }))}
                    placeholder="e.g. Row A"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700">Floor (Optional)</label>
                  <select
                    value={singleForm.floor_id ?? ''}
                    onChange={(e) =>
                      setSingleForm((prev) => ({
                        ...prev,
                        floor_id: e.target.value ? Number(e.target.value) : null,
                        zone_id: null,
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  >
                    <option value="">No specific floor</option>
                    {floorList.map((fl) => (
                      <option key={fl.id} value={fl.id}>
                        {fl.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Zone (Optional)</label>
                  <select
                    value={singleForm.zone_id ?? ''}
                    onChange={(e) => {
                      const zId = e.target.value ? Number(e.target.value) : null;
                      const foundZone = floorList.flatMap((fl) => fl.zones).find((z) => z.id === zId);
                      setSingleForm((prev) => ({
                        ...prev,
                        zone_id: zId,
                        floor_id: foundZone ? foundZone.floor_id : prev.floor_id,
                      }));
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  >
                    <option value="">No specific zone</option>
                    {availableZonesForSingle.map((zn) => (
                      <option key={zn.id} value={zn.id}>
                        {zn.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700">Vehicle Type</label>
                  <select
                    value={singleForm.vehicle_type}
                    onChange={(e) =>
                      setSingleForm((prev) => ({
                        ...prev,
                        vehicle_type: e.target.value as SupportedVehicles,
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
                  <label className="block font-semibold text-slate-700">Rate Override (₹/hr)</label>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step="1"
                    value={singleForm.price_per_hour_override ?? ''}
                    onChange={(e) =>
                      setSingleForm((prev) => ({
                        ...prev,
                        price_per_hour_override: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    placeholder="Default"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Status</label>
                  <select
                    value={singleForm.availability_status}
                    onChange={(e) =>
                      setSingleForm((prev) => ({
                        ...prev,
                        availability_status: e.target.value as SpaceAvailabilityStatus,
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  >
                    <option value="available">Available</option>
                    <option value="maintenance">Maintenance</option>
                    <option value="unavailable">Unavailable</option>
                  </select>
                </div>
              </div>

              {singleError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{singleError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setSingleOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-[#101828]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={singleBusy}
                  className="rounded-lg bg-[#101828] px-4 py-2 font-semibold text-white hover:bg-[#1D2939] disabled:opacity-50"
                >
                  {singleBusy ? 'Saving...' : editingSpace ? 'Save Changes' : 'Create Space'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Generator Modal */}
      {bulkOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-base font-bold text-[#101828]">Bulk Generate Numbered Bays</h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Quickly generate sequential bays (e.g. A01–A12) mapped to a floor and zone.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                aria-label="Close modal"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleBulkSubmit} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700">Prefix</label>
                  <input
                    required
                    maxLength={16}
                    value={bulkForm.prefix}
                    onChange={(e) =>
                      setBulkForm((prev) => ({ ...prev, prefix: e.target.value.toUpperCase() }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono font-semibold text-[#101828]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Start #</label>
                  <input
                    type="number"
                    min={0}
                    max={9999}
                    value={bulkForm.start_number}
                    onChange={(e) =>
                      setBulkForm((prev) => ({ ...prev, start_number: Number(e.target.value) || 1 }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Count</label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={bulkForm.count}
                    onChange={(e) =>
                      setBulkForm((prev) => ({ ...prev, count: Math.max(1, Number(e.target.value) || 1) }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Digits</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={bulkForm.pad_width}
                    onChange={(e) =>
                      setBulkForm((prev) => ({
                        ...prev,
                        pad_width: Math.max(1, Math.min(5, Number(e.target.value) || 2)),
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700">Floor (Optional)</label>
                  <select
                    value={bulkForm.floor_id ?? ''}
                    onChange={(e) =>
                      setBulkForm((prev) => ({
                        ...prev,
                        floor_id: e.target.value ? Number(e.target.value) : null,
                        zone_id: null,
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  >
                    <option value="">No specific floor</option>
                    {floorList.map((fl) => (
                      <option key={fl.id} value={fl.id}>
                        {fl.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Zone (Optional)</label>
                  <select
                    value={bulkForm.zone_id ?? ''}
                    onChange={(e) => {
                      const zId = e.target.value ? Number(e.target.value) : null;
                      const foundZone = floorList.flatMap((fl) => fl.zones).find((z) => z.id === zId);
                      setBulkForm((prev) => ({
                        ...prev,
                        zone_id: zId,
                        floor_id: foundZone ? foundZone.floor_id : prev.floor_id,
                      }));
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  >
                    <option value="">No specific zone</option>
                    {availableZonesForBulk.map((zn) => (
                      <option key={zn.id} value={zn.id}>
                        {zn.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700">Row Label</label>
                  <input
                    maxLength={32}
                    value={bulkForm.row_label ?? ''}
                    onChange={(e) => setBulkForm((prev) => ({ ...prev, row_label: e.target.value }))}
                    placeholder="e.g. Row A"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[#101828]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Vehicle Type</label>
                  <select
                    value={bulkForm.vehicle_type}
                    onChange={(e) =>
                      setBulkForm((prev) => ({
                        ...prev,
                        vehicle_type: e.target.value as SupportedVehicles,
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
                  <label className="block font-semibold text-slate-700">Rate Override</label>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step="1"
                    value={bulkForm.price_per_hour_override ?? ''}
                    onChange={(e) =>
                      setBulkForm((prev) => ({
                        ...prev,
                        price_per_hour_override: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    placeholder="Default"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-[#101828]"
                  />
                </div>
              </div>

              {bulkError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{bulkError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 font-semibold text-[#101828]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bulkBusy}
                  className="rounded-lg bg-[#101828] px-4 py-2 font-semibold text-white hover:bg-[#1D2939] disabled:opacity-50"
                >
                  {bulkBusy ? 'Generating...' : 'Generate Spaces'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
