/**
 * File purpose: Implements the equipment page application page, including its presentation, state, validation, and service interactions.
 * Fallback/error behavior: optional data uses module-defined defaults; service and browser failures are surfaced to callers or page error state.
 * Known issues: see docs/documentation.md for audit findings that affect this module or its verification path.
 */
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@frontend/lib/supabase';
import { getCurrentOrganizationId } from '@frontend/lib/organization';
import { daysUntilDate, formatIsoDate as formatDate } from '@frontend/lib/date-utils';
import { type ReadinessState } from '@frontend/lib/readiness';
import { Link } from 'react-router-dom';
import { conciseEquipmentTitle } from '../../sms/lib/management-of-change';
import { aircraftClasses } from '../lib/aircraft-classes';
import { maintenanceDue, type MaintenanceIntervalStatus, maintenanceLabel, maintenanceTone, worstMaintenance } from '../../compliance/lib/authorizations';

/**
 * Purpose: Defines the ordered type options used for UI choices and workflow decisions in equipment page.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const typeOptions = ['Drone', 'Controller', 'Battery', 'Payload', 'Ground Support', 'Filtration / Water System', 'Camera / Sensor', 'Charger', 'Safety Kit', 'Chemical / Material', 'Other'];
/**
 * Purpose: Defines the ordered status options used for UI choices and workflow decisions in equipment page.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const statusOptions = ['Available', 'In Use', 'Maintenance', 'Inactive', 'Retired'];
/**
 * Purpose: Defines the ordered maintenance filter options used for UI choices and workflow decisions in equipment page.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const maintenanceFilterOptions = ['All', 'Not Scheduled', 'Due Soon', 'Overdue'];
const chemicalMaterialType = 'Chemical / Material';
/**
 * Purpose: Defines the ordered chemical document types used for UI choices and workflow decisions in equipment page.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const chemicalDocumentTypes = ['Safety Data Sheet (SDS)', 'Product Label', 'Technical Data Sheet (TDS)'] as const;
/**
 * Purpose: Defines the chemical document type data contract used by the equipment page module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type ChemicalDocumentType = (typeof chemicalDocumentTypes)[number];

/**
 * Purpose: Provides the stable default shape for initial form state in the equipment page workflow.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const initialFormState = {
  name: '',
  equipmentType: typeOptions[0],
  make: '',
  model: '',
  serialNumber: '',
  faaRegistrationNumber: '',
  airworthyConfirmed: '',
  remoteIdStatus: '',
  maximumWindSpeedMph: '',
  aircraftClass: '',
  assignedLocation: '',
  status: statusOptions[0],
  maintenanceDueDate: '',
  notes: '',
  productCategory: '',
  typicalMixRatio: '',
  applicationNotes: '',
  purpose: '',
  epaRegistrationNumber: '',
  signalWord: '',
  restrictedUseProduct: 'No',
  introducesNewCapability: 'No',
  capabilityName: ''
};

/**
 * Purpose: Represents equipment data read, written, or rendered by the equipment page workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type Equipment = {
  id: string;
  name: string;
  equipment_type: string;
  make: string | null;
  model: string | null;
  serial_number: string | null;
  faa_registration_number: string | null;
  airworthy_confirmed: boolean | null;
  remote_id_status: string | null;
  maximum_wind_speed_mph: number | null;
  aircraft_class: string | null;
  flight_hours?: { flight_count: number; flight_hours: number | string; last_flight_at: string | null } | null;
  maintenance_intervals?: MaintenanceIntervalStatus[];
  assigned_location: string | null;
  status: string;
  maintenance_due_date: string | null;
  notes: string | null;
  product_category: string | null;
  typical_mix_ratio: string | null;
  application_notes: string | null;
  purpose: string | null;
  epa_registration_number: string | null;
  signal_word: string | null;
  restricted_use_product: boolean | null;
  equipment_reference_documents?: EquipmentReferenceDocument[];
  updated_at: string;
};

/**
 * Purpose: Represents the complete equipment form state used by the equipment page workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type EquipmentFormState = typeof initialFormState;

/**
 * Purpose: Represents equipment reference document data read, written, or rendered by the equipment page workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type EquipmentReferenceDocument = {
  id: string;
  equipment_id: string;
  document_type: ChemicalDocumentType;
  file_name: string;
  display_file_name: string | null;
  storage_path: string;
  created_at: string;
};

/**
 * Purpose: Represents pending reference document data read, written, or rendered by the equipment page workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type PendingReferenceDocument = { documentType: ChemicalDocumentType; file: File };

const equipmentReferenceDocumentsBucket = 'equipment-reference-documents';

/**
 * Computes get error message for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function getErrorMessage(error: unknown, fallbackMessage: string) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' && error.message) return error.message;
  return fallbackMessage;
}

/**
 * Computes get maintenance status for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function getMaintenanceStatus(equipment: Equipment): 'not-scheduled' | 'due-soon' | 'overdue' {
  if (!equipment.maintenance_due_date) return 'not-scheduled';

  const remainingDays = daysUntilDate(equipment.maintenance_due_date);

  if (remainingDays < 0) return 'overdue';
  if (remainingDays <= 30) return 'due-soon';

  return 'not-scheduled';
}

/**
 * Computes get readiness state for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function getReadinessState(equipment: Equipment): ReadinessState {
  if (equipment.status === 'Retired') {
    return {
      label: 'Retired',
      detail: 'Removed from operational equipment assignments.',
      className: 'border-slate-200 bg-slate-100 text-slate-700',
      sortOrder: 5
    };
  }

  if (equipment.status === 'Maintenance') {
    return {
      label: 'Maintenance',
      detail: 'Do not assign until maintenance is complete.',
      className: 'border-red-200 bg-red-50 text-red-700',
      sortOrder: 0
    };
  }

  if (equipment.maintenance_due_date) {
    const remainingDays = daysUntilDate(equipment.maintenance_due_date);

    if (remainingDays < 0) {
      return {
        label: 'Overdue',
        detail: `Maintenance overdue by ${Math.abs(remainingDays)} day${Math.abs(remainingDays) === 1 ? '' : 's'}.`,
        className: 'border-red-200 bg-red-50 text-red-700',
        sortOrder: 1
      };
    }

    if (remainingDays <= 30) {
      return {
        label: 'Due Soon',
        detail: `Maintenance due in ${remainingDays} day${remainingDays === 1 ? '' : 's'}.`,
        className: 'border-amber-200 bg-amber-50 text-amber-700',
        sortOrder: 2
      };
    }
  }

  if (equipment.status === 'In Use') {
    return {
      label: 'Assigned',
      detail: 'Currently assigned or checked out for operations.',
      className: 'border-blue-200 bg-blue-50 text-blue-700',
      sortOrder: 3
    };
  }

  return {
    label: 'Ready',
    detail: equipment.maintenance_due_date
      ? `Maintenance current through ${formatDate(equipment.maintenance_due_date)}.`
      : 'Available with no scheduled maintenance blocker.',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    sortOrder: 4
  };
}

/**
 * Computes to form state for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function toFormState(equipment: Equipment): EquipmentFormState {
  return {
    name: equipment.name,
    equipmentType: equipment.equipment_type,
    make: equipment.make ?? '',
    model: equipment.model ?? '',
    serialNumber: equipment.serial_number ?? '',
    faaRegistrationNumber: equipment.faa_registration_number ?? '',
    airworthyConfirmed: equipment.airworthy_confirmed === true ? 'Yes' : equipment.airworthy_confirmed === false ? 'No' : '',
    remoteIdStatus: equipment.remote_id_status ?? '',
    maximumWindSpeedMph: equipment.maximum_wind_speed_mph?.toString() ?? '',
    aircraftClass: equipment.aircraft_class ?? '',
    assignedLocation: equipment.assigned_location ?? '',
    status: equipment.status,
    maintenanceDueDate: equipment.maintenance_due_date ?? '',
    notes: equipment.notes ?? '',
    productCategory: equipment.product_category ?? '',
    typicalMixRatio: equipment.typical_mix_ratio ?? '',
    applicationNotes: equipment.application_notes ?? '',
    purpose: equipment.purpose ?? '',
    epaRegistrationNumber: equipment.epa_registration_number ?? '',
    signalWord: equipment.signal_word ?? '',
    restrictedUseProduct: equipment.restricted_use_product ? 'Yes' : 'No',
    introducesNewCapability: 'No',
    capabilityName: ''
  };
}

/**
 * Determines is chemical material for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function isChemicalMaterial(formData: EquipmentFormState | Equipment) {
  return ('equipmentType' in formData ? formData.equipmentType : formData.equipment_type) === chemicalMaterialType;
}

/**
 * Computes sanitize storage name for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function sanitizeStorageName(value: string) {
  return value.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'document';
}

/**
 * Computes build equipment payload for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildEquipmentPayload(formData: EquipmentFormState) {
  const chemical = formData.equipmentType === chemicalMaterialType;
  return {
    name: formData.name.trim(),
    equipment_type: formData.equipmentType,
    make: formData.make.trim() || null,
    model: formData.model.trim() || null,
    serial_number: formData.serialNumber.trim() || null,
    faa_registration_number: formData.faaRegistrationNumber.trim() || null,
    airworthy_confirmed: formData.equipmentType === 'Drone' ? (formData.airworthyConfirmed === 'Yes' ? true : formData.airworthyConfirmed === 'No' ? false : null) : null,
    remote_id_status: formData.equipmentType === 'Drone' ? formData.remoteIdStatus || null : null,
    maximum_wind_speed_mph: formData.equipmentType === 'Drone' && formData.maximumWindSpeedMph.trim() ? Number(formData.maximumWindSpeedMph) : null,
    aircraft_class: formData.equipmentType === 'Drone' ? formData.aircraftClass || null : null,
    assigned_location: formData.assignedLocation.trim() || null,
    status: formData.status,
    maintenance_due_date: formData.maintenanceDueDate || null,
    notes: formData.notes.trim() || null,
    product_category: chemical ? formData.productCategory.trim() || null : null,
    typical_mix_ratio: chemical ? formData.typicalMixRatio.trim() || null : null,
    application_notes: chemical ? formData.applicationNotes.trim() || null : null,
    purpose: chemical ? formData.purpose.trim() || null : null,
    epa_registration_number: chemical ? formData.epaRegistrationNumber.trim() || null : null,
    signal_word: chemical ? formData.signalWord.trim() || null : null,
    restricted_use_product: chemical ? formData.restrictedUseProduct === 'Yes' : null,
    updated_at: new Date().toISOString()
  };
}

/**
 * Renders the equipment interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
export function EquipmentPage() {
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [formData, setFormData] = useState<EquipmentFormState>(initialFormState);
  const [editingEquipmentId, setEditingEquipmentId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');
  const [maintenanceFilter, setMaintenanceFilter] = useState('All');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingEquipmentId, setDeletingEquipmentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [pendingDocuments, setPendingDocuments] = useState<PendingReferenceDocument[]>([]);
  const [createdMocId, setCreatedMocId] = useState<string | null>(null);
  // Card that shows the last update confirmation, so inline saves report back where the user is looking.
  const [updatedEquipmentId, setUpdatedEquipmentId] = useState<string | null>(null);
  const editFormRef = useRef<HTMLFormElement>(null);

  /**
   * Performs load equipment for the surrounding workflow.
   * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
   */
  async function loadEquipment(): Promise<string | null> {
    setIsLoading(true);
    setError(null);

    try {
      const { data, error: equipmentError } = await supabase
        .from('equipment')
        .select('id, name, equipment_type, make, model, serial_number, faa_registration_number, airworthy_confirmed, remote_id_status, maximum_wind_speed_mph, aircraft_class, assigned_location, status, maintenance_due_date, notes, product_category, typical_mix_ratio, application_notes, epa_registration_number, signal_word, restricted_use_product, purpose, updated_at')
        .order('status', { ascending: true })
        .order('name', { ascending: true });

      if (equipmentError) throw equipmentError;

      const equipmentRows = (data ?? []) as Equipment[];
      const equipmentIds = equipmentRows.map((item) => item.id);
      const documentsByEquipmentId = new Map<string, EquipmentReferenceDocument[]>();

      if (equipmentIds.length > 0) {
        const { data: referenceDocuments, error: documentsError } = await supabase
          .from('equipment_reference_documents')
          .select('id, equipment_id, document_type, file_name, display_file_name, storage_path, created_at')
          .in('equipment_id', equipmentIds)
          .order('created_at', { ascending: true });

        if (documentsError) throw documentsError;
        for (const document of referenceDocuments ?? []) {
          const documents = documentsByEquipmentId.get(document.equipment_id) ?? [];
          documents.push(document as EquipmentReferenceDocument);
          documentsByEquipmentId.set(document.equipment_id, documents);
        }
      }

      // Flight totals are informational; a failure here leaves the list usable.
      const hoursByEquipmentId = new Map<string, Equipment['flight_hours']>();
      if (equipmentIds.length > 0) {
        const { data: hours } = await supabase
          .from('aircraft_flight_hours')
          .select('equipment_id, flight_count, flight_hours, last_flight_at')
          .in('equipment_id', equipmentIds);
        for (const row of (hours ?? []) as { equipment_id: string; flight_count: number; flight_hours: number | string; last_flight_at: string | null }[]) {
          hoursByEquipmentId.set(row.equipment_id, row);
        }
      }
      // Interval status is a reminder; a failure here also leaves the list usable.
      const intervalsByEquipmentId = new Map<string, MaintenanceIntervalStatus[]>();
      if (equipmentIds.length > 0) {
        const { data: intervalRows } = await supabase.from('maintenance_interval_status').select('*').in('equipment_id', equipmentIds);
        for (const row of (intervalRows ?? []) as unknown as MaintenanceIntervalStatus[]) {
          intervalsByEquipmentId.set(row.equipment_id, [...(intervalsByEquipmentId.get(row.equipment_id) ?? []), row]);
        }
      }

      setEquipment(
        equipmentRows.map((item) => ({
          ...item,
          equipment_reference_documents: documentsByEquipmentId.get(item.id) ?? [],
          flight_hours: hoursByEquipmentId.get(item.id) ?? null,
          maintenance_intervals: intervalsByEquipmentId.get(item.id) ?? [],
        })),
      );
      return null;
    } catch (loadError) {
      const message = getErrorMessage(loadError, 'Unable to load equipment. Please try again.');
      setError(message);
      return message;
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadEquipment();
  }, []);

  // The edit form replaces its record card in place; nudge it into view only if it overflows the viewport.
  useEffect(() => {
    if (!editingEquipmentId) return;
    const form = editFormRef.current;
    form?.scrollIntoView?.({ block: 'nearest' });
    form?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }, [editingEquipmentId]);

  const readinessCounts = useMemo(() => {
    return equipment.reduce(
      (counts, item) => {
        const readiness = getReadinessState(item);
        if (readiness.label === 'Ready') counts.ready += 1;
        if (readiness.label === 'Due Soon') counts.dueSoon += 1;
        if (readiness.label === 'Overdue' || readiness.label === 'Maintenance') counts.blocked += 1;
        if (item.status !== 'Retired') counts.active += 1;
        return counts;
      },
      { ready: 0, dueSoon: 0, blocked: 0, active: 0 }
    );
  }, [equipment]);

  const filteredEquipment = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();

    function matchesFilters(item: Equipment) {
      if (statusFilter !== 'All' && item.status !== statusFilter) return false;
      if (typeFilter !== 'All' && item.equipment_type !== typeFilter) return false;
      if (maintenanceFilter !== 'All' && getMaintenanceStatus(item) !== maintenanceFilter.toLowerCase().replace(' ', '-')) return false;
      if (!normalizedSearch) return true;

      return [item.name, item.equipment_type, item.make, item.model, item.serial_number, item.faa_registration_number, item.assigned_location]
        .filter(Boolean)
        .some((value) => value?.toLowerCase().includes(normalizedSearch));
    }

    // The record being edited stays listed so its inline form (and Save/Cancel) never vanishes on a filter change.
    let filtered = equipment.filter((item) => item.id === editingEquipmentId || matchesFilters(item));

    // Custom sorting when maintenance filter is active
    if (maintenanceFilter !== 'All') {
      filtered.sort((left, right) => {
        if (!left.maintenance_due_date && !right.maintenance_due_date) return left.name.localeCompare(right.name);
        if (!left.maintenance_due_date) return 1;
        if (!right.maintenance_due_date) return -1;

        const leftDays = daysUntilDate(left.maintenance_due_date);
        const rightDays = daysUntilDate(right.maintenance_due_date);

        // For "Due Soon", sort by soonest first (ascending days)
        if (maintenanceFilter === 'Due Soon') {
          return leftDays - rightDays;
        }

        // For "Overdue", sort by furthest past first (most negative first)
        if (maintenanceFilter === 'Overdue') {
          return leftDays - rightDays;
        }

        return left.name.localeCompare(right.name);
      });
    } else {
      // Default sorting when no maintenance filter
      filtered.sort((left, right) => {
        const readinessDifference = getReadinessState(left).sortOrder - getReadinessState(right).sortOrder;
        if (readinessDifference !== 0) return readinessDifference;
        return left.name.localeCompare(right.name);
      });
    }

    return filtered;
  }, [equipment, searchQuery, statusFilter, typeFilter, maintenanceFilter, editingEquipmentId]);

  /**
   * Renders the update field interface and coordinates its user interactions.
   * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
   */
  function updateField(field: keyof EquipmentFormState, value: string) {
    setFormData((current) => ({ ...current, [field]: value }));
    setSaveMessage(null);
    setCreatedMocId(null);
  }

  /**
   * Handles reset form while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function resetForm() {
    setFormData(initialFormState);
    setEditingEquipmentId(null);
    setIsFormOpen(false);
    setPendingDocuments([]);
    setError(null);
    setSaveMessage(null);
    setCreatedMocId(null);
    setUpdatedEquipmentId(null);
  }

  /**
   * Handles add while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function handleAdd() {
    setFormData(initialFormState);
    setEditingEquipmentId(null);
    setIsFormOpen(true);
    setPendingDocuments([]);
    setError(null);
    setSaveMessage(null);
    setCreatedMocId(null);
    setUpdatedEquipmentId(null);
  }

  /**
   * Implements validate form for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function validateForm() {
    if (!formData.name.trim()) return 'Equipment name is required.';
    if (!formData.equipmentType) return 'Equipment type is required.';
    if (!formData.status) return 'Status is required.';
    if (formData.equipmentType === chemicalMaterialType && !formData.productCategory.trim()) return 'Product category is required for Chemical / Material records.';
    if (formData.maximumWindSpeedMph.trim() && (!Number.isFinite(Number(formData.maximumWindSpeedMph)) || Number(formData.maximumWindSpeedMph) <= 0)) return 'Maximum wind speed must be a positive number.';
    if (!editingEquipmentId && formData.introducesNewCapability === 'Yes' && !formData.capabilityName.trim()) return 'Name the new operational capability before starting its review.';
    return null;
  }

  /**
   * Performs add pending document for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function addPendingDocument(documentType: ChemicalDocumentType, files: FileList | null) {
    if (!files?.length) return;
    setPendingDocuments((current) => [...current, ...Array.from(files).map((file) => ({ documentType, file }))]);
  }

  /**
   * Handles remove pending document while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function removePendingDocument(index: number) {
    setPendingDocuments((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  /**
   * Implements upload pending documents for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  async function uploadPendingDocuments(equipmentId: string, organizationId: string) {
    await Promise.all(pendingDocuments.map(async ({ documentType, file }) => {
      const storagePath = `${organizationId}/${equipmentId}/${crypto.randomUUID()}-${sanitizeStorageName(file.name)}`;
      const { error: uploadError } = await supabase.storage.from(equipmentReferenceDocumentsBucket).upload(storagePath, file, { contentType: file.type || 'application/pdf', upsert: false });
      if (uploadError) throw uploadError;
      const { error: insertError } = await supabase.from('equipment_reference_documents').insert({ equipment_id: equipmentId, organization_id: organizationId, document_type: documentType, file_name: storagePath.split('/').pop() ?? file.name, display_file_name: file.name, storage_path: storagePath, file_size: file.size, mime_type: file.type || 'application/pdf' });
      if (insertError) throw insertError;
    }));
  }

  /**
   * Handles submit while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setError(null);
    setSaveMessage(null);
    setIsSaving(true);
    let equipmentSaved = false;

    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!userData.user) throw new Error('You must be signed in to save equipment.');

      const payload = buildEquipmentPayload(formData);
      const successMessage = editingEquipmentId ? 'Equipment record updated.' : 'Equipment record added.';

      if (editingEquipmentId) {
        const { data: updated, error: updateError } = await supabase.from('equipment').update(payload).eq('id', editingEquipmentId).select('id, organization_id').single();
        if (updateError) throw updateError;
        equipmentSaved = true;
        if (pendingDocuments.length) await uploadPendingDocuments(updated.id, updated.organization_id);
      } else {
        const organizationId = await getCurrentOrganizationId(userData.user.id);

        if (!organizationId) {
          throw new Error('Finish company onboarding before adding equipment.');
        }

        const { data: inserted, error: insertError } = await supabase.from('equipment').insert({
          ...payload,
          organization_id: organizationId,
          user_id: userData.user.id
        }).select('id, organization_id').single();

        if (insertError) throw insertError;
        equipmentSaved = true;
        if (pendingDocuments.length) await uploadPendingDocuments(inserted.id, inserted.organization_id);
        if (formData.introducesNewCapability === 'Yes') {
          const { data: moc, error: mocError } = await supabase.rpc('start_management_of_change', {
            change_title: conciseEquipmentTitle(formData.name, formData.make, formData.model),
            change_description: `New ${formData.equipmentType} may introduce ${formData.capabilityName.trim()}.`,
            change_source: 'Equipment',
            requested_change_type: 'New operational capability',
            linked_equipment_id: inserted.id,
            capability_name: formData.capabilityName.trim(),
          });
          if (mocError) throw mocError;
          setCreatedMocId(String((moc as { id: string }).id));
        }
      }

      setFormData(initialFormState);
      setEditingEquipmentId(null);
      setIsFormOpen(false);
      setPendingDocuments([]);
      setUpdatedEquipmentId(editingEquipmentId);
      setSaveMessage(formData.introducesNewCapability === 'Yes' && !editingEquipmentId ? 'This equipment change introduces a new operational capability. A Management of Change review has been started.' : successMessage);
      await loadEquipment();
    } catch (saveError) {
      const message = getErrorMessage(saveError, 'Unable to save equipment. Please try again.');
      if (equipmentSaved) {
        setFormData(initialFormState);
        setEditingEquipmentId(null);
        setIsFormOpen(false);
        setPendingDocuments([]);
        setUpdatedEquipmentId(editingEquipmentId);
        setSaveMessage(editingEquipmentId ? 'Equipment record updated.' : 'Equipment record added.');
        const loadError = await loadEquipment();
        const saveLabel = editingEquipmentId ? 'updated' : 'added';
        setError(`Equipment record ${saveLabel}, but follow-up work failed: ${message}${loadError ? ` Equipment could not be refreshed: ${loadError}` : ''}`);
      } else {
        setError(message);
      }
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * Handles delete while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  async function handleDelete(item: Equipment) {
    const confirmed = window.confirm(`Delete ${item.name}? This cannot be undone.`);
    if (!confirmed) return;

    setDeletingEquipmentId(item.id);
    setError(null);
    setSaveMessage(null);
    setUpdatedEquipmentId(null);

    try {
      const { error: deleteError } = await supabase.from('equipment').delete().eq('id', item.id);
      if (deleteError) throw deleteError;

      if (editingEquipmentId === item.id) resetForm();
      setSaveMessage('Equipment record deleted.');
      await loadEquipment();
    } catch (deleteError) {
      setError(getErrorMessage(deleteError, 'Unable to delete equipment. Please try again.'));
    } finally {
      setDeletingEquipmentId(null);
    }
  }

  /**
   * Handles edit while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function handleEdit(item: Equipment) {
    setEditingEquipmentId(item.id);
    setIsFormOpen(true);
    setFormData(toFormState(item));
    setPendingDocuments([]);
    setError(null);
    setSaveMessage(null);
    setCreatedMocId(null);
    setUpdatedEquipmentId(null);
  }

  const showChemicalFields = formData.equipmentType === chemicalMaterialType;

  // One form instance serves both modes: Add renders it above the list, Edit renders it in place of the record card.
  const equipmentForm = isFormOpen ? (
      <form
        ref={editingEquipmentId ? editFormRef : undefined}
        className={editingEquipmentId ? 'rounded-xl border-2 border-brand-700 bg-white p-4 shadow-md ring-4 ring-brand-100 sm:p-6' : 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6'}
        onSubmit={handleSubmit}
        noValidate
        aria-label={editingEquipmentId ? `Edit ${formData.name || 'equipment'}` : 'Add equipment'}
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            {editingEquipmentId ? <span className="inline-flex rounded-full bg-brand-700 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white">Editing</span> : null}
            <h2 className="mt-1 text-lg font-semibold text-brand-900">{editingEquipmentId ? 'Edit Equipment' : 'Add Equipment'}</h2>
            <p className="mt-1 text-sm text-slate-600">Fields marked * are required. Add maintenance, tracking, and chemical/material reference fields when applicable.</p>
          </div>
          <button type="button" className="text-sm font-medium text-brand-700 hover:text-brand-900" onClick={resetForm} disabled={isSaving}>
            Cancel
          </button>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-slate-700">
            Equipment name <span aria-hidden="true" className="text-red-700">*</span>
            <input
              aria-label="Equipment name"
              required
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              type="text"
              value={formData.name}
              onChange={(event) => updateField('name', event.target.value)}
              placeholder="Mavic 3 Enterprise"
              disabled={isSaving}
            />
          </label>

          {!editingEquipmentId?<><label className="block text-sm font-medium text-slate-700">Does this equipment introduce a new operational capability?<select className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base sm:py-2 sm:text-sm" value={formData.introducesNewCapability} onChange={event=>updateField('introducesNewCapability',event.target.value)}><option>No</option><option>Yes</option></select></label>{formData.introducesNewCapability==='Yes'?<label className="block text-sm font-medium text-slate-700">New capability name <span aria-hidden="true" className="text-red-700">*</span><input aria-label="New capability name" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base sm:py-2 sm:text-sm" value={formData.capabilityName} onChange={event=>updateField('capabilityName',event.target.value)} placeholder="Thermal Inspection"/></label>:null}</>:null}

          <label className="block text-sm font-medium text-slate-700">
            Type <span aria-hidden="true" className="text-red-700">*</span>
            <select
              aria-label="Type"
              required
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              value={formData.equipmentType}
              onChange={(event) => updateField('equipmentType', event.target.value)}
              disabled={isSaving}
            >
              {typeOptions.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm font-medium text-slate-700">
            Make
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              type="text"
              value={formData.make}
              onChange={(event) => updateField('make', event.target.value)}
              placeholder="DJI"
              disabled={isSaving}
            />
          </label>

          <label className="block text-sm font-medium text-slate-700">
            Model
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              type="text"
              value={formData.model}
              onChange={(event) => updateField('model', event.target.value)}
              placeholder="M3E"
              disabled={isSaving}
            />
          </label>

          <label className="block text-sm font-medium text-slate-700">
            Serial number
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              type="text"
              value={formData.serialNumber}
              onChange={(event) => updateField('serialNumber', event.target.value)}
              placeholder="SN-001"
              disabled={isSaving}
            />
          </label>

          <label className="block text-sm font-medium text-slate-700">
            FAA registration
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              type="text"
              value={formData.faaRegistrationNumber}
              onChange={(event) => updateField('faaRegistrationNumber', event.target.value)}
              placeholder="FA3ABC1234"
              disabled={isSaving}
            />
          </label>

          {formData.equipmentType === 'Drone' ? (
            <>
              <label className="block text-sm font-medium text-slate-700">
                Aircraft condition for safe operation
                <select
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base sm:py-2 sm:text-sm"
                  value={formData.airworthyConfirmed}
                  onChange={(event) => updateField('airworthyConfirmed', event.target.value)}
                  disabled={isSaving}
                >
                  <option value="">Not confirmed</option>
                  <option value="Yes">Confirmed safe for operation</option>
                  <option value="No">Not safe for operation</option>
                </select>
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Remote ID operation basis
                <select
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base sm:py-2 sm:text-sm"
                  value={formData.remoteIdStatus}
                  onChange={(event) => updateField('remoteIdStatus', event.target.value)}
                  disabled={isSaving}
                >
                  <option value="">Not determined</option>
                  <option value="Compliant">Standard Remote ID compliant</option>
                  <option value="FRIA">Operating within an approved FRIA</option>
                  <option value="Not Applicable">Operator verified an applicable exception</option>
                </select>
                <span className="mt-1 block text-xs text-slate-500">Verify the applicable Part 89 requirements and any exception with current FAA guidance.</span>
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Aircraft class
                <select
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base sm:py-2 sm:text-sm"
                  value={formData.aircraftClass}
                  onChange={(event) => updateField('aircraftClass', event.target.value)}
                  disabled={isSaving}
                >
                  <option value="">Not set</option>
                  {aircraftClasses.map((aircraftClass) => <option key={aircraftClass} value={aircraftClass}>{aircraftClass}</option>)}
                </select>
                <span className="mt-1 block text-xs text-slate-500">Used to match pilot qualifications for this aircraft.</span>
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Manufacturer maximum wind speed (MPH)
                <input
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base sm:py-2 sm:text-sm"
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={formData.maximumWindSpeedMph}
                  onChange={(event) => updateField('maximumWindSpeedMph', event.target.value)}
                  placeholder="Use the aircraft manual"
                  disabled={isSaving}
                />
              </label>
            </>
          ) : null}

          <label className="block text-sm font-medium text-slate-700">
            Status <span aria-hidden="true" className="text-red-700">*</span>
            <select
              aria-label="Status"
              required
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              value={formData.status}
              onChange={(event) => updateField('status', event.target.value)}
              disabled={isSaving}
            >
              {statusOptions.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm font-medium text-slate-700">
            Maintenance due
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              type="date"
              value={formData.maintenanceDueDate}
              onChange={(event) => updateField('maintenanceDueDate', event.target.value)}
              disabled={isSaving}
            />
          </label>

          <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
            Assigned location
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              type="text"
              value={formData.assignedLocation}
              onChange={(event) => updateField('assignedLocation', event.target.value)}
              placeholder="Main kit, truck 2, or current job site"
              disabled={isSaving}
            />
          </label>

          {showChemicalFields ? (
            <div className="rounded-xl border border-brand-100 bg-brand-50/40 p-4 sm:col-span-2">
              <h3 className="text-sm font-semibold text-brand-900">Chemical / Material Details</h3>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-slate-700">Product Name<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={formData.name} onChange={(event) => updateField('name', event.target.value)} disabled={isSaving} /></label>
                <label className="block text-sm font-medium text-slate-700">Manufacturer<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={formData.make} onChange={(event) => updateField('make', event.target.value)} disabled={isSaving} /></label>
                <label className="block text-sm font-medium text-slate-700">Product Category <span aria-hidden="true" className="text-red-700">*</span><input aria-label="Product Category" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={formData.productCategory} onChange={(event) => updateField('productCategory', event.target.value)} placeholder="Cleaner, carrier water, pesticide, surfactant" disabled={isSaving} /></label>
                <label className="block text-sm font-medium text-slate-700">Typical Mix Ratio<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={formData.typicalMixRatio} onChange={(event) => updateField('typicalMixRatio', event.target.value)} placeholder="Optional" disabled={isSaving} /></label>
                <label className="block text-sm font-medium text-slate-700 sm:col-span-2">Purpose<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={formData.purpose} onChange={(event) => updateField('purpose', event.target.value)} placeholder="Exterior window cleaning detergent, rinse water, herbicide" disabled={isSaving} /></label>
                <label className="block text-sm font-medium text-slate-700 sm:col-span-2">Application Notes<textarea className="mt-1 min-h-20 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={formData.applicationNotes} onChange={(event) => updateField('applicationNotes', event.target.value)} placeholder="Optional" disabled={isSaving} /></label>
                <label className="block text-sm font-medium text-slate-700">EPA Registration Number<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={formData.epaRegistrationNumber} onChange={(event) => updateField('epaRegistrationNumber', event.target.value)} disabled={isSaving} /></label>
                <label className="block text-sm font-medium text-slate-700">Signal Word<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={formData.signalWord} onChange={(event) => updateField('signalWord', event.target.value)} placeholder="Caution, Warning, Danger" disabled={isSaving} /></label>
                <label className="block text-sm font-medium text-slate-700">Restricted Use Product<select className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" value={formData.restrictedUseProduct} onChange={(event) => updateField('restrictedUseProduct', event.target.value)} disabled={isSaving}><option>No</option><option>Yes</option></select></label>
              </div>
              <div className="mt-4 space-y-3"><p className="text-sm font-semibold text-brand-900">Reference Documents</p>{chemicalDocumentTypes.map((documentType) => <label key={documentType} className="block text-sm font-medium text-slate-700">{documentType}<input className="mt-1 block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple onChange={(event) => addPendingDocument(documentType, event.target.files)} disabled={isSaving} /></label>)}{pendingDocuments.length ? <ul className="rounded-lg bg-white p-3 text-sm text-slate-700">{pendingDocuments.map((doc, index) => <li key={`${doc.documentType}-${doc.file.name}-${index}`} className="flex justify-between gap-3 py-1"><span>{doc.documentType}: {doc.file.name}</span><button type="button" className="text-red-700" onClick={() => removePendingDocument(index)}>Remove</button></li>)}</ul> : null}</div>
            </div>
          ) : null}

          <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
            Notes
            <textarea
              className="mt-1 min-h-24 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
              value={formData.notes}
              onChange={(event) => updateField('notes', event.target.value)}
              placeholder="Maintenance notes, kit contents, firmware details, or assignment constraints."
              disabled={isSaving}
            />
          </label>
        </div>

        {error ? <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p> : null}
        {saveMessage ? <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{saveMessage}</p> : null}

        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <button
            type="submit"
            className="w-full rounded-lg bg-brand-700 px-4 py-3 text-sm font-semibold text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:bg-slate-300 sm:w-auto"
            disabled={isSaving}
          >
            {isSaving ? 'Saving...' : editingEquipmentId ? 'Save Changes' : 'Add Equipment'}
          </button>
          {editingEquipmentId ? (
            <button
              type="button"
              className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400 sm:w-auto"
              onClick={resetForm}
              disabled={isSaving}
            >
              Cancel
            </button>
          ) : null}
        </div>
      </form>
  ) : null;

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-sm font-medium text-slate-500">Repository</p>
            <h1 className="mt-1 text-2xl font-semibold text-brand-900">Equipment</h1>
            <p className="mt-2 text-sm text-slate-600">
              Track aircraft, payloads, support gear, chemicals/materials, maintenance windows, and operational readiness.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 text-center sm:min-w-64">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-lg font-semibold text-brand-900">{readinessCounts.active}</p>
              <p className="text-xs text-slate-500">Active Items</p>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
              <p className="text-lg font-semibold text-emerald-700">{readinessCounts.ready}</p>
              <p className="text-xs text-emerald-700">Ready</p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
              <p className="text-lg font-semibold text-amber-700">{readinessCounts.dueSoon}</p>
              <p className="text-xs text-amber-700">Due Soon</p>
            </div>
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2">
              <p className="text-lg font-semibold text-red-700">{readinessCounts.blocked}</p>
              <p className="text-xs text-red-700">Blocked</p>
            </div>
          </div>
        </div>
      </div>

      {isFormOpen && !editingEquipmentId ? equipmentForm : (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 shadow-sm sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-brand-900">Equipment Records</h2>
              <p className="mt-1 text-sm text-slate-600">Review current equipment readiness, then add or edit a record when needed.</p>
            </div>
            <button
              type="button"
              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-700 px-4 py-3 text-sm font-medium text-white transition hover:bg-brand-900 sm:min-h-0 sm:py-2"
              onClick={handleAdd}
            >
              + Add Equipment
            </button>
          </div>
          {error && !editingEquipmentId ? <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p> : null}
          {saveMessage && !updatedEquipmentId ? <div className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700"><p>{saveMessage}</p>{createdMocId?<div className="mt-2 flex gap-3"><Link className="font-semibold underline" to={`/sms/moc/${createdMocId}`}>Review now</Link><button type="button" className="font-semibold underline" onClick={()=>setCreatedMocId(null)}>Review later</button></div>:null}</div> : null}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-brand-900">Equipment Records</h2>
            <p className="mt-1 text-sm text-slate-600">Search by name, serial, registration, make, model, type, or location.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-4 lg:min-w-[52rem]">
            <label className="block text-sm font-medium text-slate-700 sm:col-span-2 lg:col-span-1">
              Search
              <input
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search equipment"
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Status
              <select
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="All">All statuses</option>
                {statusOptions.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Type
              <select
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100"
                value={typeFilter}
                onChange={(event) => setTypeFilter(event.target.value)}
              >
                <option value="All">All types</option>
                {typeOptions.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Maintenance
              <select
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100"
                value={maintenanceFilter}
                onChange={(event) => setMaintenanceFilter(event.target.value)}
              >
                {maintenanceFilterOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {isLoading ? <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Loading equipment...</p> : null}
          {!isLoading && filteredEquipment.length === 0 ? (
            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">No equipment records match the current filters.</p>
          ) : null}
          {filteredEquipment.map((item, index) => {
            const readiness = getReadinessState(item);
            const isDeleting = deletingEquipmentId === item.id;

            if (editingEquipmentId === item.id) return <div key={item.id}>{equipmentForm}</div>;

            return (
              <article key={item.id} className={`rounded-xl border border-slate-200 p-4 ${index % 2 === 1 ? 'bg-[#F3F8FF]' : 'bg-white'}`}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-semibold text-brand-900">{item.name}</h3>
                      <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${readiness.className}`}>{readiness.label}</span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-slate-600">
                      {item.equipment_type} {item.make || item.model ? `• ${[item.make, item.model].filter(Boolean).join(' ')}` : ''}
                    </p>
                    <p className="mt-2 text-sm text-slate-600">{readiness.detail}</p>
                    {isChemicalMaterial(item) ? <p className="mt-1 text-sm text-slate-600">{[item.product_category, item.typical_mix_ratio ? `Mix: ${item.typical_mix_ratio}` : null].filter(Boolean).join(' • ')}</p> : null}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="rounded-lg bg-white px-3 py-2 text-sm font-medium text-brand-700 shadow-sm hover:text-brand-900" onClick={() => handleEdit(item)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="rounded-lg bg-white px-3 py-2 text-sm font-medium text-red-700 shadow-sm hover:text-red-900 disabled:cursor-not-allowed disabled:text-slate-400"
                      onClick={() => void handleDelete(item)}
                      disabled={isDeleting}
                    >
                      {isDeleting ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                </div>

                {saveMessage && updatedEquipmentId === item.id ? <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700" role="status">{saveMessage}</p> : null}

                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="font-medium text-slate-500">Status</dt>
                    <dd className="text-slate-800">{item.status}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-slate-500">Maintenance Due</dt>
                    <dd className="text-slate-800">{formatDate(item.maintenance_due_date)}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-slate-500">Serial</dt>
                    <dd className="text-slate-800">{item.serial_number || 'Not tracked'}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-slate-500">FAA Registration</dt>
                    <dd className="text-slate-800">{item.faa_registration_number || 'Not tracked'}</dd>
                  </div>
                  {item.equipment_type === 'Drone' ? (
                    <>
                      <div>
                        <dt className="font-medium text-slate-500">Aircraft Class</dt>
                        <dd className="text-slate-800">{item.aircraft_class || 'Not set'}</dd>
                      </div>
                      <div>
                        <dt className="font-medium text-slate-500">Flight Hours</dt>
                        <dd className="text-slate-800">
                          {item.flight_hours ? `${Number(item.flight_hours.flight_hours).toFixed(1)} h · ${item.flight_hours.flight_count} ${item.flight_hours.flight_count === 1 ? 'flight' : 'flights'}` : 'No flights logged'}
                        </dd>
                      </div>
                    </>
                  ) : null}
                  <div>
                    <dt className="font-medium text-slate-500">Maintenance Intervals</dt>
                    <dd className="text-slate-800">
                      {item.maintenance_intervals?.length ? (() => {
                        const level = worstMaintenance(item.maintenance_intervals);
                        const due = item.maintenance_intervals.filter((interval) => maintenanceDue(interval).level !== 'ok').map((interval) => interval.task_name);
                        return <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${maintenanceTone[level]}`}>{maintenanceLabel[level]}{due.length ? `: ${due.join(', ')}` : ''}</span>;
                      })() : 'None set'}
                      {' '}<Link className="text-xs font-semibold text-brand-700 underline" to={`/equipment/${item.id}`}>Maintenance &amp; history</Link>
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="font-medium text-slate-500">Location</dt>
                    <dd className="text-slate-800">{item.assigned_location || 'Not assigned'}</dd>
                  </div>
                  {isChemicalMaterial(item) ? (<>
                    <div><dt className="font-medium text-slate-500">Purpose</dt><dd className="text-slate-800">{item.purpose || 'Not provided'}</dd></div>
                    <div><dt className="font-medium text-slate-500">EPA Reg. No.</dt><dd className="text-slate-800">{item.epa_registration_number || 'Not tracked'}</dd></div>
                    <div><dt className="font-medium text-slate-500">Signal Word</dt><dd className="text-slate-800">{item.signal_word || 'Not tracked'}</dd></div>
                    <div><dt className="font-medium text-slate-500">Restricted Use</dt><dd className="text-slate-800">{item.restricted_use_product ? 'Yes' : 'No'}</dd></div>
                    <div><dt className="font-medium text-slate-500">Documents</dt><dd className="text-slate-800">{item.equipment_reference_documents?.length ?? 0} uploaded</dd></div>
                  </>) : null}
                  <div className="sm:col-span-2">
                    <dt className="font-medium text-slate-500">Notes</dt>
                    <dd className="text-slate-800">{item.notes || 'No notes'}</dd>
                  </div>
                </dl>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
