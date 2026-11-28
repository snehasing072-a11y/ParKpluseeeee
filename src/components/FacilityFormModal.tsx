import { useState, type FormEvent } from 'react';
import { AlertCircle, MapPin, X } from 'lucide-react';
import { ApiValidationError, createOwnerFacility, updateOwnerFacility } from '../api/client';
import type {
  LotCategory,
  OwnerFacility,
  OwnerFacilityPayload,
  SupportedVehicles,
} from '../types/parking';

interface FacilityFormModalProps {
  facility: OwnerFacility | null;
  onClose: () => void;
  onSaved: (facility: OwnerFacility) => void;
}

const HUB_COORDINATE_PRESETS: { label: string; area: string; lat: number; lng: number }[] = [
  { label: 'Pari Chowk', area: 'Pari Chowk', lat: 28.4671, lng: 77.5138 },
  { label: 'Alpha 1', area: 'Alpha 1', lat: 28.4744, lng: 77.5039 },
  { label: 'Knowledge Park II', area: 'Knowledge Park II', lat: 28.4622, lng: 77.4956 },
  { label: 'Beta 2', area: 'Beta 2', lat: 28.4819, lng: 77.5158 },
  { label: 'Delta 1', area: 'Delta 1', lat: 28.4867, lng: 77.5236 },
];

export function FacilityFormModal({ facility, onClose, onSaved }: FacilityFormModalProps) {
  const isEditing = Boolean(facility);

  const [name, setName] = useState(facility?.name ?? '');
  const [address, setAddress] = useState(facility?.address ?? '');
  const [area, setArea] = useState(facility?.area ?? 'Pari Chowk');
  const [lotType, setLotType] = useState<LotCategory>(
    (facility?.lot_type as LotCategory) ?? 'market',
  );
  const [supportedVehicles, setSupportedVehicles] = useState<SupportedVehicles>(
    (facility?.supported_vehicles as SupportedVehicles) ?? 'both',
  );
  const [latitude, setLatitude] = useState(
    facility ? String(facility.latitude) : '28.4671',
  );
  const [longitude, setLongitude] = useState(
    facility ? String(facility.longitude) : '77.5138',
  );
  const [capacity, setCapacity] = useState(facility ? String(facility.capacity) : '80');
  const [bookableCapacity, setBookableCapacity] = useState(
    facility ? String(facility.bookable_capacity) : '40',
  );
  const [pricePerHour, setPricePerHour] = useState(
    facility ? String(facility.price_per_hour) : '30',
  );
  const [is24Hours, setIs24Hours] = useState(facility?.is_24_hours ?? false);
  const [openingTime, setOpeningTime] = useState(facility?.opening_time ?? '06:00');
  const [closingTime, setClosingTime] = useState(
    facility && facility.closing_time !== '24:00' ? facility.closing_time : '22:00',
  );
  const [isActive, setIsActive] = useState(facility?.is_active ?? true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    const nextErrors: Record<string, string> = {};

    const cleanName = name.trim();
    const cleanAddress = address.trim();
    const cleanArea = area.trim();
    const latNum = Number(latitude);
    const lngNum = Number(longitude);
    const capNum = Number(capacity);
    const bookableNum = Number(bookableCapacity);
    const priceNum = Number(pricePerHour);

    if (cleanName.length < 3) nextErrors.name = 'Name must be at least 3 characters.';
    if (cleanAddress.length < 5) nextErrors.address = 'Address must be at least 5 characters.';
    if (cleanArea.length < 2) nextErrors.area = 'Area is required.';
    if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
      nextErrors.latitude = 'Latitude must be between -90 and 90.';
    }
    if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
      nextErrors.longitude = 'Longitude must be between -180 and 180.';
    }
    if (!Number.isInteger(capNum) || capNum < 1 || capNum > 10000) {
      nextErrors.capacity = 'Total capacity must be a whole number between 1 and 10,000.';
    }
    if (!Number.isInteger(bookableNum) || bookableNum < 0) {
      nextErrors.bookable_capacity = 'Bookable capacity must be 0 or greater.';
    } else if (Number.isInteger(capNum) && bookableNum > capNum) {
      nextErrors.bookable_capacity = 'Bookable capacity cannot exceed total capacity.';
    }
    if (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 5000) {
      nextErrors.price_per_hour = 'Hourly price must be between 0 and 5,000.';
    }
    if (!is24Hours) {
      if (!/^\d{2}:\d{2}$/.test(openingTime)) nextErrors.opening_time = 'Use HH:MM format.';
      if (!/^\d{2}:\d{2}$/.test(closingTime)) nextErrors.closing_time = 'Use HH:MM format.';
      if (openingTime === closingTime) {
        nextErrors.closing_time = 'Closing time must differ from opening time unless 24 Hours.';
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }
    setFieldErrors({});

    const payload: OwnerFacilityPayload = {
      name: cleanName,
      address: cleanAddress,
      area: cleanArea,
      lot_type: lotType,
      latitude: Number(latNum.toFixed(6)),
      longitude: Number(lngNum.toFixed(6)),
      capacity: capNum,
      bookable_capacity: bookableNum,
      price_per_hour: Number(priceNum.toFixed(2)),
      supported_vehicles: supportedVehicles,
      opening_time: is24Hours ? '00:00' : openingTime,
      closing_time: is24Hours ? '24:00' : closingTime,
      is_24_hours: is24Hours,
      is_active: isActive,
    };

    setSubmitting(true);
    try {
      const saved =
        isEditing && facility
          ? await updateOwnerFacility(facility.id, payload)
          : await createOwnerFacility(payload);
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiValidationError) {
        const mapped: Record<string, string> = {};
        for (const item of err.errors) {
          if (item.field) mapped[item.field] = item.message;
        }
        setFieldErrors(mapped);
        setErrorMessage(err.message);
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to save facility.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="facility-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 id="facility-modal-title" className="text-xl font-bold text-[#101828]">
              {isEditing ? 'Edit Parking Facility' : 'Add New Parking Facility'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Configure facility location, total capacity, bookable capacity, hourly pricing, and operating hours.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#101828]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-5" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="facility-name" className="block text-xs font-semibold text-[#101828]">
                Facility Name
              </label>
              <input
                id="facility-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Alpha 1 Central Plaza Deck"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm text-[#101828] focus:border-[#00B8C8] focus:outline-none"
              />
              {fieldErrors.name && <p className="mt-1 text-xs text-red-600">{fieldErrors.name}</p>}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="facility-address" className="block text-xs font-semibold text-[#101828]">
                Street Address
              </label>
              <input
                id="facility-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g., Plot C-14, Alpha 1 Commercial Belt, Greater Noida"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm text-[#101828] focus:border-[#00B8C8] focus:outline-none"
              />
              {fieldErrors.address && (
                <p className="mt-1 text-xs text-red-600">{fieldErrors.address}</p>
              )}
            </div>

            <div>
              <label htmlFor="facility-area" className="block text-xs font-semibold text-[#101828]">
                Area / Sector
              </label>
              <input
                id="facility-area"
                type="text"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="e.g., Alpha 1"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm text-[#101828] focus:border-[#00B8C8] focus:outline-none"
              />
              {fieldErrors.area && <p className="mt-1 text-xs text-red-600">{fieldErrors.area}</p>}
            </div>

            <div>
              <label htmlFor="facility-type" className="block text-xs font-semibold text-[#101828]">
                Parking Type
              </label>
              <select
                id="facility-type"
                value={lotType}
                onChange={(e) => setLotType(e.target.value as LotCategory)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-[#101828] focus:border-[#00B8C8] focus:outline-none"
              >
                <option value="market">Market</option>
                <option value="office">Office</option>
                <option value="mall">Mall</option>
                <option value="transit">Transit</option>
                <option value="campus">Campus</option>
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101828]">
                <MapPin className="h-3.5 w-3.5 text-[#008C99]" />
                Location Coordinates
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {HUB_COORDINATE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setLatitude(String(preset.lat));
                      setLongitude(String(preset.lng));
                      if (!area.trim()) setArea(preset.area);
                    }}
                    className="whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-[#00B8C8] hover:text-[#101828]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="facility-lat" className="block text-xs font-medium text-slate-600">
                  Latitude
                </label>
                <input
                  id="facility-lat"
                  type="number"
                  step="0.0001"
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums text-[#101828] focus:border-[#00B8C8] focus:outline-none"
                />
                {fieldErrors.latitude && (
                  <p className="mt-1 text-xs text-red-600">{fieldErrors.latitude}</p>
                )}
              </div>
              <div>
                <label htmlFor="facility-lng" className="block text-xs font-medium text-slate-600">
                  Longitude
                </label>
                <input
                  id="facility-lng"
                  type="number"
                  step="0.0001"
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums text-[#101828] focus:border-[#00B8C8] focus:outline-none"
                />
                {fieldErrors.longitude && (
                  <p className="mt-1 text-xs text-red-600">{fieldErrors.longitude}</p>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="facility-capacity" className="block text-xs font-semibold text-[#101828]">
                Total Capacity (slots)
              </label>
              <input
                id="facility-capacity"
                type="number"
                min={1}
                max={10000}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm tabular-nums text-[#101828] focus:border-[#00B8C8] focus:outline-none"
              />
              {fieldErrors.capacity && (
                <p className="mt-1 text-xs text-red-600">{fieldErrors.capacity}</p>
              )}
            </div>

            <div>
              <label htmlFor="facility-bookable" className="block text-xs font-semibold text-[#101828]">
                Bookable Capacity
              </label>
              <input
                id="facility-bookable"
                type="number"
                min={0}
                max={10000}
                value={bookableCapacity}
                onChange={(e) => setBookableCapacity(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm tabular-nums text-[#101828] focus:border-[#00B8C8] focus:outline-none"
              />
              {fieldErrors.bookable_capacity && (
                <p className="mt-1 text-xs text-red-600">{fieldErrors.bookable_capacity}</p>
              )}
            </div>

            <div>
              <label htmlFor="facility-price" className="block text-xs font-semibold text-[#101828]">
                Hourly Price (₹)
              </label>
              <input
                id="facility-price"
                type="number"
                min={0}
                max={5000}
                step="1"
                value={pricePerHour}
                onChange={(e) => setPricePerHour(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm tabular-nums text-[#101828] focus:border-[#00B8C8] focus:outline-none"
              />
              {fieldErrors.price_per_hour && (
                <p className="mt-1 text-xs text-red-600">{fieldErrors.price_per_hour}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-semibold text-[#101828]">Supported Vehicles</span>
              <div className="mt-1.5 flex items-center gap-1 rounded-lg border border-slate-200 bg-[#F5F7FA] p-1">
                {[
                  { value: 'both', label: 'Car & Bike' },
                  { value: 'car', label: 'Car Only' },
                  { value: 'bike', label: 'Bike Only' },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSupportedVehicles(opt.value as SupportedVehicles)}
                    className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                      supportedVehicles === opt.value
                        ? 'bg-white text-[#101828] shadow-sm'
                        : 'text-slate-600 hover:text-[#101828]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col justify-end">
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-[#101828]">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#101828] focus:ring-[#00D4E5]"
                />
                <span>Listing active for driver discovery</span>
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-[#101828]">Operating Hours</span>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={is24Hours}
                  onChange={(e) => setIs24Hours(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#101828] focus:ring-[#00D4E5]"
                />
                Open 24 Hours
              </label>
            </div>

            {!is24Hours && (
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="facility-open" className="block text-xs font-medium text-slate-600">
                    Opening Time
                  </label>
                  <input
                    id="facility-open"
                    type="time"
                    value={openingTime}
                    onChange={(e) => setOpeningTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums text-[#101828] focus:border-[#00B8C8] focus:outline-none"
                  />
                  {fieldErrors.opening_time && (
                    <p className="mt-1 text-xs text-red-600">{fieldErrors.opening_time}</p>
                  )}
                </div>
                <div>
                  <label htmlFor="facility-close" className="block text-xs font-medium text-slate-600">
                    Closing Time
                  </label>
                  <input
                    id="facility-close"
                    type="time"
                    value={closingTime}
                    onChange={(e) => setClosingTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums text-[#101828] focus:border-[#00B8C8] focus:outline-none"
                  />
                  {fieldErrors.closing_time && (
                    <p className="mt-1 text-xs text-red-600">{fieldErrors.closing_time}</p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-[#F5F7FA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="whitespace-nowrap rounded-lg bg-[#101828] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1D2939] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting
                ? 'Saving...'
                : isEditing
                  ? 'Save Changes'
                  : 'Create Facility'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
