/**
 * File purpose: Implements the new proposal page application page, including its presentation, state, validation, and service interactions.
 * Fallback/error behavior: optional data uses module-defined defaults; service and browser failures are surfaced to callers or page error state.
 * Known issues: see docs/documentation.md for audit findings that affect this module or its verification path.
 */
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '@frontend/lib/supabase';
import { getCurrentOrganizationId } from '@frontend/lib/organization';
import { OrganizationIdentityCard } from '@frontend/features/settings/components/organization-identity-card';
import { PROPOSAL_OBSTACLE_RADIUS_NM, ProposalSiteCheck } from '@frontend/features/site-intel/components/proposal-site-check';
import { runSiteBrief } from '@frontend/features/site-intel/lib/site-brief-api';
import { normalizeAddress } from '@frontend/features/site-intel/lib/brief-freshness';
import {
  createCustomPreliminaryHazard,
  fallbackHazardLibrary,
  getSelectedHazardName,
  getVisibleHazards,
  searchHazards,
  selectLibraryHazard,
  summarizeSelectedHazards,
  normalizeSelectedHazards,
  restoreSystemHazardMappings,
  type HazardLibraryEntry,
  type SelectedPreliminaryHazard
} from '@frontend/features/safety/lib/preliminary-hazard-library';
import { loadOrganizationSettingsForUser, type OrganizationSettings } from '@frontend/features/settings/lib/organization-settings';
import { getProposalScopeDefaults, hasCustomizedProposalScope } from '@frontend/features/jobs/lib/proposal-scope';
import { getCrewCredentialLabel, getCrewCredentialWarnings, getEquipmentMaintenanceLabel } from '@frontend/features/jobs/lib/operation-readiness';
import { formatIsoDate, todayIsoDate } from '@frontend/lib/date-utils';
import { ProposalQualifications } from '@frontend/features/jobs/components/proposal-qualifications';
import { normalizeQualificationSections, type QualificationSectionKey } from '@frontend/features/jobs/lib/bid-qualifications';
import {
  applyPrimaryServiceTypeDefault,
  normalizeProposalEquipment,
  normalizeProposalPersonnel,
  resolveProposalRpicBioSnapshot,
  proposalPersonnelRoles,
  proposalStatuses,
  serviceTypes,
  type ProposalEquipmentAssignment,
  type ProposalPersonnelAssignment
} from '@frontend/features/jobs/lib/workflow-types';
/**
 * Purpose: Stores the shared airspace classes structure used by the new proposal page module.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const airspaceClasses = ['Not reviewed', 'Class B', 'Class C', 'Class D', 'Class E', 'Class G'];
/**
 * Purpose: Defines the ordered blocked equipment statuses used for UI choices and workflow decisions in new proposal page.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const blockedEquipmentStatuses = new Set(['Archived', 'Retired', 'Out-of-Service', 'Out of Service', 'Maintenance', 'Inactive']);

/**
 * Purpose: Defines the pending service type change data contract used by the new proposal page module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type PendingServiceTypeChange = {
  nextServiceType: string;
  deliverables: string;
  exclusions: string;
};

/**
 * Purpose: Represents the complete proposal form state used by the new proposal page workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type ProposalFormState = {
  clientName: string;
  contactName: string;
  phone: string;
  email: string;
  proposalName: string;
  serviceType: string;
  siteAddress: string;
  description: string;
  deliverables: string;
  exclusions: string;
  airspaceClass: string;
  relevantAirportHeliport: string;
  knownAirspaceRestrictions: string;
  laancRequired: string;
  additionalAuthorizationRequired: string;
  proposalAmount: string;
  estimatedDuration: string;
  paymentTerms: string;
  validUntil: string;
  status: string;
};

const initialScopeDefaults = getProposalScopeDefaults(serviceTypes[0]);

/**
 * Purpose: Provides the stable default shape for initial form state in the new proposal page workflow.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const initialFormState: ProposalFormState = {
  clientName: '',
  contactName: '',
  phone: '',
  email: '',
  proposalName: '',
  serviceType: serviceTypes[0],
  siteAddress: '',
  description: '',
  deliverables: initialScopeDefaults.deliverables,
  exclusions: initialScopeDefaults.exclusions,
  airspaceClass: airspaceClasses[0],
  relevantAirportHeliport: '',
  knownAirspaceRestrictions: '',
  laancRequired: 'No',
  additionalAuthorizationRequired: 'No',
  proposalAmount: '',
  estimatedDuration: '',
  paymentTerms: '',
  validUntil: '',
  status: proposalStatuses[0]
};


/**
 * Purpose: Represents proposal record data read, written, or rendered by the new proposal page workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type ProposalRecord = {
  qualification_sections?: string[] | null;
  id: string;
  organization_id: string;
  user_id: string;
  client_name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  proposal_number: string | null;
  proposal_name: string;
  service_type: string;
  site_address: string | null;
  description: string | null;
  deliverables: string | null;
  exclusions: string | null;
  proposed_rpic_id: string | null;
  proposed_rpic_name: string | null;
  proposed_rpic_credentials: string | null;
  proposed_rpic_bio: string | null;
  airspace_class: string | null;
  relevant_airport_heliport: string | null;
  known_airspace_restrictions: string | null;
  laanc_required: boolean | null;
  additional_authorization_required: boolean | null;
  hazard_assessment: unknown;
  proposal_equipment: unknown;
  proposal_personnel: unknown;
  proposal_amount: number | string | null;
  estimated_duration: string | null;
  payment_terms: string | null;
  valid_until: string | null;
  status: string | null;
};

/**
 * Purpose: Represents repository equipment data read, written, or rendered by the new proposal page workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type RepositoryEquipment = {
  id: string;
  name: string;
  equipment_type: string;
  make: string | null;
  model: string | null;
  status: string;
  purpose: string | null;
  maintenance_due_date?: string | null;
};

/**
 * Purpose: Defines the rpic snapshot data contract used by the new proposal page module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */

/**
 * Purpose: Defines the proposed rpic data contract used by the new proposal page module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type ProposedRpic = {
  id: string;
  full_name: string;
  role: string;
  status: string;
  part_107_certificate_number: string | null;
  part_107_expiration_date: string | null;
  certifications_summary: string | null;
  professional_bio: string | null;
  training_expiration_date: string | null;
};

/**
 * Computes create proposal number for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function createProposalNumber() {
  const now = new Date();
  const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  const timeStamp = now.toISOString().slice(11, 19).replace(/:/g, '');
  return `PRO-${dateStamp}-${timeStamp}`;
}

/**
 * Computes build fallback credentials for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildFallbackCredentials(person: ProposedRpic | null) {
  if (!person) return null;
  const credentials = person.certifications_summary?.trim();
  if (credentials) return credentials;

  const part107 = person.part_107_certificate_number?.trim();
  const recurrentTrainingDue = person.part_107_expiration_date ? `recurrent training due ${person.part_107_expiration_date}` : null;
  const fallback = [part107 ? `Part 107 ${part107}` : null, recurrentTrainingDue].filter(Boolean).join(' • ');
  return fallback || null;
}

/**
 * Computes get error message for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unable to save proposal. Please try again.';
}

/**
 * Computes to boolean for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function toBoolean(value: string) {
  return value === 'Yes';
}

/**
 * Computes from boolean for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function fromBoolean(value: boolean | null | undefined) {
  return value ? 'Yes' : 'No';
}

/**
 * Computes to date input value for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function toDateInputValue(value: string | null) {
  return value ? value.slice(0, 10) : '';
}


/**
 * Computes get default equipment purpose for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function getDefaultEquipmentPurpose(equipmentType: string, serviceType: string) {
  const normalizedType = equipmentType.trim().toLowerCase();
  if (normalizedType === 'drone') return `Primary aircraft supporting ${serviceType || '[service type]'}`;
  if (normalizedType === 'payload') return 'Payload delivery and application system';
  if (normalizedType === 'ground support') return 'Ground support and site control';
  if (normalizedType === 'filtration / water system' || normalizedType === 'filtration' || normalizedType === 'water system') return 'Purified water production on site';
  if (normalizedType === 'camera / sensor' || normalizedType === 'camera' || normalizedType === 'sensor') return 'Visual documentation and inspection';
  if (normalizedType === 'chemical / material') return 'Operational material for the assigned service scope';
  return '';
}

/**
 * Computes format equipment name for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function formatEquipmentName(equipment: Pick<ProposalEquipmentAssignment, 'equipment_name' | 'make' | 'model'>) {
  const makeModel = [equipment.make, equipment.model].filter(Boolean).join(' ').trim();
  return makeModel ? `${equipment.equipment_name} — ${makeModel}` : equipment.equipment_name;
}

/**
 * Determines is equipment selectable for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function isEquipmentSelectable(equipment: RepositoryEquipment) {
  return !blockedEquipmentStatuses.has(equipment.status);
}

/**
 * Implements map proposal to form state for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function mapProposalToFormState(proposal: ProposalRecord) {
  return {
    clientName: proposal.client_name ?? '',
    contactName: proposal.contact_name ?? '',
    phone: proposal.phone ?? '',
    email: proposal.email ?? '',
    proposalName: proposal.proposal_name ?? '',
    serviceType: proposal.service_type || serviceTypes[0],
    siteAddress: proposal.site_address ?? '',
    description: proposal.description ?? '',
    deliverables: proposal.deliverables ?? getProposalScopeDefaults(proposal.service_type).deliverables,
    exclusions: proposal.exclusions ?? getProposalScopeDefaults(proposal.service_type).exclusions,
    airspaceClass: proposal.airspace_class ?? airspaceClasses[0],
    relevantAirportHeliport: proposal.relevant_airport_heliport ?? '',
    knownAirspaceRestrictions: proposal.known_airspace_restrictions ?? '',
    laancRequired: fromBoolean(proposal.laanc_required),
    additionalAuthorizationRequired: fromBoolean(proposal.additional_authorization_required),
    proposalAmount: proposal.proposal_amount === null || proposal.proposal_amount === undefined ? '' : String(proposal.proposal_amount),
    estimatedDuration: proposal.estimated_duration ?? '',
    paymentTerms: proposal.payment_terms ?? '',
    validUntil: toDateInputValue(proposal.valid_until),
    status: proposal.status || proposalStatuses[0]
  };
}

/**
 * Renders the new proposal interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
export function NewProposalPage() {
  const navigate = useNavigate();
  const { proposalId } = useParams();
  // Set when the proposal was saved but its site check was not; shown in the Check site panel.
  const siteCheckWarning = (useLocation().state as { siteCheckWarning?: string } | null)?.siteCheckWarning ?? null;
  const isEditMode = Boolean(proposalId);
  const [formData, setFormData] = useState(initialFormState);
  const [hazardLibrary, setHazardLibrary] = useState<HazardLibraryEntry[]>(fallbackHazardLibrary);
  const [selectedHazards, setSelectedHazards] = useState<SelectedPreliminaryHazard[]>([]);
  const [customHazard, setCustomHazard] = useState({ hazardName: '', category: '', mitigation: '' });
  const [organizationSettings, setOrganizationSettings] = useState<OrganizationSettings | null>(null);
  const [personnel, setPersonnel] = useState<ProposedRpic[]>([]);
  const [equipment, setEquipment] = useState<RepositoryEquipment[]>([]);
  const [selectedEquipment, setSelectedEquipment] = useState<ProposalEquipmentAssignment[]>([]);
  const [selectedPersonnel, setSelectedPersonnel] = useState<ProposalPersonnelAssignment[]>([]);
  const [qualificationSections, setQualificationSections] = useState<QualificationSectionKey[]>([]);
  const [loadedProposal, setLoadedProposal] = useState<ProposalRecord | null>(null);
  const [isLoadingProposal, setIsLoadingProposal] = useState(Boolean(proposalId));
  const [isLoadingOrganization, setIsLoadingOrganization] = useState(true);
  const [isLoadingPersonnel, setIsLoadingPersonnel] = useState(true);
  const [isLoadingEquipment, setIsLoadingEquipment] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingServiceTypeChange, setPendingServiceTypeChange] = useState<PendingServiceTypeChange | null>(null);
  const serviceTypeTouched = useRef(false);

  useEffect(() => {
    let isMounted = true;

    /**
     * Performs load company identity for the surrounding workflow.
     * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
     */
    async function loadCompanyIdentity() {
      setIsLoadingOrganization(true);

      try {
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError) throw userError;

        const userId = userData.user?.id;
        if (!userId) {
          if (isMounted) setOrganizationSettings(null);
          return;
        }

        const settings = await loadOrganizationSettingsForUser(userId);
        if (isMounted) {
          setOrganizationSettings(settings);
          if (!proposalId && settings?.defaultPaymentTerms) {
            setFormData((current) => current.paymentTerms.trim() ? current : { ...current, paymentTerms: settings.defaultPaymentTerms });
          }
          if (!proposalId) {
            setFormData((current) => {
              const serviceType = applyPrimaryServiceTypeDefault(current.serviceType, settings?.primaryServiceType, serviceTypeTouched.current);
              // Only swap scope defaults the operator has not edited yet.
              if (serviceType === current.serviceType || hasCustomizedProposalScope(current, current.serviceType)) return current;
              const defaults = getProposalScopeDefaults(serviceType);
              return { ...current, serviceType, deliverables: defaults.deliverables, exclusions: defaults.exclusions };
            });
          }
        }
      } catch {
        if (isMounted) setOrganizationSettings(null);
      } finally {
        if (isMounted) setIsLoadingOrganization(false);
      }
    }

    /**
     * Performs load personnel for the surrounding workflow.
     * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
     */
    async function loadPersonnel() {
      setIsLoadingPersonnel(true);

      try {
        const { data, error: personnelError } = await supabase
          .from('personnel')
          .select('id, full_name, role, status, part_107_certificate_number, part_107_expiration_date, certifications_summary, professional_bio, training_expiration_date')
          .eq('status', 'Active')
          .order('full_name', { ascending: true });

        if (personnelError) throw personnelError;
        if (isMounted) setPersonnel((data ?? []) as ProposedRpic[]);
      } catch (loadError) {
        if (isMounted) setError(getErrorMessage(loadError));
      } finally {
        if (isMounted) setIsLoadingPersonnel(false);
      }
    }

    /**
     * Performs load equipment for the surrounding workflow.
     * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
     */
    async function loadEquipment() {
      setIsLoadingEquipment(true);

      try {
        const { data, error: equipmentError } = await supabase
          .from('equipment')
          .select('id, name, equipment_type, make, model, status, purpose, maintenance_due_date')
          .not('status', 'in', '(Archived,Retired,Out-of-Service,"Out of Service")')
          .order('name', { ascending: true });

        if (equipmentError) throw equipmentError;
        if (isMounted) setEquipment((data ?? []) as RepositoryEquipment[]);
      } catch (loadError) {
        if (isMounted) setError(getErrorMessage(loadError));
      } finally {
        if (isMounted) setIsLoadingEquipment(false);
      }
    }

    /**
     * Performs load proposal for editing for the surrounding workflow.
     * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
     */
    async function loadProposalForEditing() {
      if (!proposalId) {
        if (isMounted) setIsLoadingProposal(false);
        return;
      }

      setIsLoadingProposal(true);

      try {
        const { data, error: proposalLoadError } = await supabase
          .from('proposals')
          .select('id, organization_id, user_id, client_name, contact_name, phone, email, proposal_number, proposal_name, service_type, site_address, description, deliverables, exclusions, proposed_rpic_id, proposed_rpic_name, proposed_rpic_credentials, proposed_rpic_bio, airspace_class, relevant_airport_heliport, known_airspace_restrictions, laanc_required, additional_authorization_required, hazard_assessment, proposal_equipment, proposal_personnel, proposal_amount, estimated_duration, payment_terms, valid_until, status, qualification_sections')
          .eq('id', proposalId)
          .is('deleted_at', null)
          .single();

        if (proposalLoadError) throw proposalLoadError;

        if (isMounted) {
          const proposal = data as ProposalRecord;
          setLoadedProposal(proposal);
          setFormData(mapProposalToFormState(proposal));
          setSelectedHazards(normalizeSelectedHazards(proposal.hazard_assessment));
          setSelectedEquipment(normalizeProposalEquipment(proposal.proposal_equipment));
          setQualificationSections(normalizeQualificationSections(proposal.qualification_sections));
          const staffing = normalizeProposalPersonnel(proposal.proposal_personnel);
          setSelectedPersonnel(staffing.length ? staffing : proposal.proposed_rpic_id && proposal.proposed_rpic_name ? [{ personnel_id: proposal.proposed_rpic_id, personnel_name: proposal.proposed_rpic_name, proposed_role: 'RPIC', qualifications_summary: proposal.proposed_rpic_credentials }] : []);
        }
      } catch (loadError) {
        if (isMounted) setError(getErrorMessage(loadError));
      } finally {
        if (isMounted) setIsLoadingProposal(false);
      }
    }

    /**
     * Performs load hazard library for the surrounding workflow.
     * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
     */
    async function loadHazardLibrary() {
      try {
        const { data, error: hazardLibraryError } = await supabase
          .from('hazard_library')
          .select('id, hazard_name, category, default_mitigation, service_types, is_universal, is_system_hazard')
          .order('category', { ascending: true })
          .order('hazard_name', { ascending: true });

        if (hazardLibraryError) throw hazardLibraryError;
        if (isMounted && data?.length) {
          setHazardLibrary(restoreSystemHazardMappings(data as HazardLibraryEntry[]));
        }
      } catch {
        if (isMounted) setHazardLibrary(fallbackHazardLibrary);
      }
    }

    void loadCompanyIdentity();
    void loadPersonnel();
    void loadEquipment();
    void loadHazardLibrary();
    void loadProposalForEditing();

    return () => {
      isMounted = false;
    };
  }, [proposalId]);

  const isFormDisabled = isSaving || isLoadingProposal;
  // A site check run before a new proposal is first saved; it is saved with the proposal.
  const unsavedSiteCheck = useRef<string | null>(null);

  function addProposedPerson(personnelId: string) {
    const person = personnel.find((item) => item.id === personnelId);
    if (!person || selectedPersonnel.some((item) => item.personnel_id === personnelId)) return;
    const qualifications = buildFallbackCredentials(person) || (person.training_expiration_date ? `Training expires ${person.training_expiration_date}` : null);
    setSelectedPersonnel((current) => [...current, { personnel_id: person.id, personnel_name: person.full_name, proposed_role: current.some((item) => item.proposed_role === 'RPIC') ? 'Crew Member' : 'RPIC', qualifications_summary: qualifications }]);
  }

  function updateProposedRole(personnelId: string, role: string) {
    setSelectedPersonnel((current) => current.map((item) => item.personnel_id === personnelId
      ? { ...item, proposed_role: role }
      : role === 'RPIC' && item.proposed_role === 'RPIC' ? { ...item, proposed_role: 'Crew Member' } : item));
  }

  /**
   * Renders the update field interface and coordinates its user interactions.
   * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
   */
  function updateField(field: keyof typeof initialFormState, value: string) {
    if (field === 'serviceType') serviceTypeTouched.current = true;
    if (field !== 'serviceType') {
      setFormData((current) => ({ ...current, [field]: value }));
      return;
    }

    setFormData((current) => {
      if (current.serviceType === value) return current;

      const defaults = getProposalScopeDefaults(value);
      const hasCustomizedScope = hasCustomizedProposalScope(
        { deliverables: current.deliverables, exclusions: current.exclusions },
        current.serviceType
      );

      if (isEditMode && hasCustomizedScope) {
        setPendingServiceTypeChange({
          nextServiceType: value,
          deliverables: current.deliverables,
          exclusions: current.exclusions
        });

        return { ...current, serviceType: value };
      }

      return {
        ...current,
        serviceType: value,
        deliverables: defaults.deliverables,
        exclusions: defaults.exclusions
      };
    });
  }

  /**
   * Handles keep current scope for service type change while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function keepCurrentScopeForServiceTypeChange() {
    if (!pendingServiceTypeChange) return;

    setFormData((current) => ({
      ...current,
      serviceType: pendingServiceTypeChange.nextServiceType,
      deliverables: pendingServiceTypeChange.deliverables,
      exclusions: pendingServiceTypeChange.exclusions
    }));
    setPendingServiceTypeChange(null);
  }

  /**
   * Handles replace scope defaults for service type change while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function replaceScopeDefaultsForServiceTypeChange() {
    if (!pendingServiceTypeChange) return;

    const defaults = getProposalScopeDefaults(pendingServiceTypeChange.nextServiceType);
    setFormData((current) => ({
      ...current,
      serviceType: pendingServiceTypeChange.nextServiceType,
      deliverables: defaults.deliverables,
      exclusions: defaults.exclusions
    }));
    setPendingServiceTypeChange(null);
  }

  /**
   * Performs add library hazard for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function addLibraryHazard(hazardId: string) {
    const libraryHazard = hazardLibrary.find((hazard) => hazard.id === hazardId);
    if (!libraryHazard) return;

    setSelectedHazards((current) =>
      current.some(
        (hazard) => hazard.id === hazardId || getSelectedHazardName(hazard).toLowerCase() === libraryHazard.hazard_name.toLowerCase()
      )
        ? current
        : [...current, selectLibraryHazard(libraryHazard)]
    );
  }

  /**
   * Handles remove hazard while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function removeHazard(hazardId: string) {
    setSelectedHazards((current) => current.filter((hazard) => hazard.id !== hazardId));
  }

  /**
   * Handles update selected hazard while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function updateSelectedHazard(hazardId: string, value: string) {
    setSelectedHazards((current) =>
      current.map((hazard) => (hazard.id === hazardId ? { ...hazard, mitigation: value } : hazard))
    );
  }

  /**
   * Handles update custom hazard while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function updateCustomHazard(field: keyof typeof customHazard, value: string) {
    setCustomHazard((current) => ({ ...current, [field]: value }));
  }

  /**
   * Performs add equipment for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function addEquipment(equipmentId: string) {
    const selected = equipment.find((item) => item.id === equipmentId);
    if (!selected || !isEquipmentSelectable(selected)) return;

    setSelectedEquipment((current) =>
      current.some((item) => item.equipment_id === selected.id)
        ? current
        : [
            ...current,
            {
              equipment_id: selected.id,
              equipment_name: selected.name,
              equipment_type: selected.equipment_type,
              make: selected.make,
              model: selected.model,
              status: selected.status,
              purpose: selected.equipment_type === 'Chemical / Material' ? (selected.purpose ?? '') : getDefaultEquipmentPurpose(selected.equipment_type, formData.serviceType)
            }
          ]
    );
  }

  /**
   * Handles remove equipment while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function removeEquipment(equipmentId: string) {
    setSelectedEquipment((current) => current.filter((item) => item.equipment_id !== equipmentId));
  }

  /**
   * Handles update equipment purpose while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function updateEquipmentPurpose(equipmentId: string, purpose: string) {
    setSelectedEquipment((current) => current.map((item) => (item.equipment_id === equipmentId ? { ...item, purpose } : item)));
  }

  /**
   * Performs add custom hazard for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function addCustomHazard() {
    const hazardName = customHazard.hazardName.trim();
    const category = customHazard.category.trim();
    const mitigation = customHazard.mitigation.trim();
    if (!hazardName || !category || !mitigation) return;

    setSelectedHazards((current) =>
      current.some((hazard) => getSelectedHazardName(hazard).toLowerCase() === hazardName.toLowerCase())
        ? current
        : [...current, createCustomPreliminaryHazard(hazardName, category, mitigation)]
    );
    setCustomHazard({ hazardName: '', category: '', mitigation: '' });
  }

  /**
   * Implements validate form for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function validateForm() {
    if (!formData.clientName.trim()) return 'Client name is required.';
    if (!formData.proposalName.trim()) return 'Proposal name is required.';
    if (!formData.serviceType) return 'Service type is required.';
    if (!formData.siteAddress.trim()) return 'Site address is required.';
    if (formData.proposalAmount && Number.isNaN(Number(formData.proposalAmount))) {
      return 'Proposal amount must be a valid number.';
    }
    return null;
  }

  /**
   * Saves a site check run before a new proposal was first saved, so it carries over to the job. The airspace data does not
   * change in the minutes between the check and the save. A failed save does not stop the proposal; it returns the reason,
   * so the page can say the site needs checking again.
   */
  async function saveUnsavedSiteCheck(newProposalId: string | null): Promise<string | null> {
    const checkedAddress = unsavedSiteCheck.current;
    if (!newProposalId || !checkedAddress || normalizeAddress(checkedAddress) !== normalizeAddress(formData.siteAddress)) return null;
    const result = await runSiteBrief({ proposalId: newProposalId, address: formData.siteAddress.trim(), obstacleRadiusNm: PROPOSAL_OBSTACLE_RADIUS_NM });
    if (!result.ok) return result.error;
    return result.snapshot ? null : result.snapshotError ?? 'It could not be saved to this proposal.';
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
    setIsSaving(true);

    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!userData.user) throw new Error('You must be signed in to save a proposal.');

      const organizationId = await getCurrentOrganizationId(userData.user.id);

      if (!organizationId) {
        throw new Error('Finish company onboarding before saving proposals.');
      }

      const summarizedHazards = summarizeSelectedHazards(selectedHazards);
      const proposedRpicAssignment = selectedPersonnel.find((assignment) => assignment.proposed_role === 'RPIC');
      const proposedRpicRecord = personnel.find((person) => person.id === proposedRpicAssignment?.personnel_id);
      const rpicSnapshot = {
        id: proposedRpicAssignment?.personnel_id ?? null,
        full_name: proposedRpicAssignment?.personnel_name ?? null,
        credentials: proposedRpicAssignment?.qualifications_summary ?? null,
        professional_bio: resolveProposalRpicBioSnapshot(
          loadedProposal?.proposed_rpic_id,
          loadedProposal?.proposed_rpic_bio,
          proposedRpicAssignment?.personnel_id,
          proposedRpicRecord?.professional_bio,
        )
      };

      const proposalPayload = {
        client_name: formData.clientName.trim(),
        contact_name: formData.contactName.trim() || null,
        phone: formData.phone.trim() || null,
        email: formData.email.trim() || null,
        proposal_name: formData.proposalName.trim(),
        service_type: formData.serviceType,
        site_address: formData.siteAddress.trim(),
        description: formData.description.trim() || null,
        deliverables: formData.deliverables.trim() || null,
        exclusions: formData.exclusions.trim() || null,
        proposed_rpic_id: rpicSnapshot.id || null,
        proposed_rpic_name: rpicSnapshot.full_name || null,
        proposed_rpic_credentials: rpicSnapshot.credentials || null,
        proposed_rpic_bio: rpicSnapshot.professional_bio || null,
        proposed_rpic: rpicSnapshot.full_name || null,
        airspace_class: formData.airspaceClass === 'Not reviewed' ? null : formData.airspaceClass,
        relevant_airport_heliport: formData.relevantAirportHeliport.trim() || null,
        known_airspace_restrictions: formData.knownAirspaceRestrictions.trim() || null,
        laanc_required: toBoolean(formData.laancRequired),
        additional_authorization_required: toBoolean(formData.additionalAuthorizationRequired),
        hazard: summarizedHazards.hazard,
        proposed_mitigation: summarizedHazards.proposedMitigation,
        hazard_assessment: selectedHazards.map(({ id, hazard_name, category, mitigation, source }) => ({ id, hazard_name, category, mitigation, source })),
        proposal_equipment: selectedEquipment.map(({ equipment_id, equipment_name, equipment_type, make, model, status, purpose }) => ({
          equipment_id,
          equipment_name,
          equipment_type,
          make,
          model,
          status,
          purpose: purpose.trim()
        })),
        proposal_personnel: selectedPersonnel,
        qualification_sections: normalizeQualificationSections(qualificationSections),
        proposal_amount: formData.proposalAmount ? Number(formData.proposalAmount) : null,
        estimated_duration: formData.estimatedDuration.trim() || null,
        payment_terms: formData.paymentTerms.trim() || null,
        valid_until: formData.validUntil || null,
        status: formData.status,
        updated_at: new Date().toISOString()
      };

      let newProposalId: string | null = null;
      if (isEditMode) {
        if (!proposalId) throw new Error('Proposal ID is missing.');

        const { error: proposalError } = await supabase
          .from('proposals')
          .update(proposalPayload)
          .eq('id', proposalId);

        if (proposalError) throw proposalError;
      } else {
        const { data: inserted, error: proposalError } = await supabase.from('proposals').insert({
          organization_id: organizationId,
          user_id: userData.user.id,
          proposal_number: createProposalNumber(),
          ...proposalPayload
        }).select('id').single();

        newProposalId = (inserted as { id?: string } | null)?.id ?? null;
        if (proposalError) throw proposalError;
      }

      const siteCheckProblem = await saveUnsavedSiteCheck(newProposalId);
      if (siteCheckProblem && newProposalId) {
        // The proposal is saved; open it so the site can be checked again, with the reason shown in the panel.
        navigate(`/proposals/${newProposalId}/edit`, { replace: true, state: { siteCheckWarning: `The proposal was saved, but its site check was not: ${siteCheckProblem} Check the site again to keep a record with the proposal.` } });
        return;
      }
      navigate('/proposals', { replace: true });
    } catch (saveError) {
      setError(getErrorMessage(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="space-y-4">
      <Link className="text-sm font-medium text-brand-700 hover:text-brand-900" to="/proposals">
        Back to Proposals
      </Link>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div>
          <p className="text-sm font-medium text-slate-500">Proposals</p>
          <h1 className="mt-1 text-2xl font-semibold text-brand-900">{isEditMode ? 'Edit Proposal' : 'Create Proposal'}</h1>
          <p className="mt-2 text-sm text-slate-600">
            {isEditMode
              ? 'Update this living proposal while preserving its proposal ID and proposal number.'
              : 'Capture the first stage of the operational lifecycle before creating a job.'}
          </p>
        </div>
      </div>

      <OrganizationIdentityCard
        organization={organizationSettings}
        title="Proposal Company Information"
        description="Company identity is auto-populated from Settings and used for proposal documents."
        isLoading={isLoadingOrganization}
      />

      <form className="space-y-4" onSubmit={handleSubmit}>
        {pendingServiceTypeChange ? (
          <ConfirmationDialog
            title="Service Type Changed"
            message="This proposal contains customized Deliverables and/or Exclusions. Would you like to replace them with the default values for the newly selected service type?"
            confirmLabel="Replace With Defaults"
            cancelLabel="Keep Current"
            onCancel={keepCurrentScopeForServiceTypeChange}
            onConfirm={replaceScopeDefaultsForServiceTypeChange}
          />
        ) : null}

        {isLoadingProposal ? (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 shadow-sm">Loading proposal details...</div>
        ) : null}

        <FormSection title="Client Information">
          <TextField label="Client Name" value={formData.clientName} onChange={(value) => updateField('clientName', value)} disabled={isFormDisabled} required />
          <TextField label="Contact Name" value={formData.contactName} onChange={(value) => updateField('contactName', value)} disabled={isFormDisabled} />
          <TextField label="Phone" type="tel" value={formData.phone} onChange={(value) => updateField('phone', value)} disabled={isFormDisabled} />
          <TextField label="Email" type="email" value={formData.email} onChange={(value) => updateField('email', value)} disabled={isFormDisabled} />
        </FormSection>

        <FormSection title="Project Information">
          <TextField label="Proposal Name" value={formData.proposalName} onChange={(value) => updateField('proposalName', value)} disabled={isFormDisabled} required />
          <SelectField label="Service Type" value={formData.serviceType} options={serviceTypes} onChange={(value) => updateField('serviceType', value)} disabled={isFormDisabled} />
          <TextField label="Site Address" value={formData.siteAddress} onChange={(value) => updateField('siteAddress', value)} disabled={isFormDisabled} required />
          <TextAreaField label="Description" value={formData.description} onChange={(value) => updateField('description', value)} disabled={isFormDisabled} />
          <TextField label="Estimated Duration" value={formData.estimatedDuration} onChange={(value) => updateField('estimatedDuration', value)} disabled={isFormDisabled} placeholder="2 Hours, Half Day, 1 Day, 2 Days" />
          <TextAreaField label="Deliverables" value={formData.deliverables} onChange={(value) => updateField('deliverables', value)} disabled={isFormDisabled} helperText="Describe what the client will receive when the work is complete." />
          <TextAreaField label="Exclusions" value={formData.exclusions} onChange={(value) => updateField('exclusions', value)} disabled={isFormDisabled} helperText="Clarify work, services, or responsibilities not included in this proposal." />
        </FormSection>

        <ProposedCrewSelection personnel={personnel} selected={selectedPersonnel} disabled={isFormDisabled || isLoadingPersonnel} isLoading={isLoadingPersonnel} onAdd={addProposedPerson} onRemove={(id) => setSelectedPersonnel((current) => current.filter((item) => item.personnel_id !== id))} onRoleChange={updateProposedRole} />

        <EquipmentSelection
          equipment={equipment}
          selectedEquipment={selectedEquipment}
          disabled={isFormDisabled}
          isLoading={isLoadingEquipment}
          onAddEquipment={addEquipment}
          onRemoveEquipment={removeEquipment}
          onUpdatePurpose={updateEquipmentPurpose}
        />

        <HazardSelection
          selectedHazards={selectedHazards}
          customHazard={customHazard}
          disabled={isFormDisabled}
          serviceType={formData.serviceType}
          hazardLibrary={hazardLibrary}
          onAddLibraryHazard={addLibraryHazard}
          onRemoveHazard={removeHazard}
          onUpdateHazard={updateSelectedHazard}
          onCustomHazardChange={updateCustomHazard}
          onAddCustomHazard={addCustomHazard}
        />

        <FormSection title="Airspace Review">
          <ProposalSiteCheck
            // A new proposal that has just been saved reopens as itself, so the panel starts again from what is saved.
            key={proposalId ?? 'new'}
            proposalId={proposalId ?? null}
            address={formData.siteAddress}
            values={{
              airspaceClass: formData.airspaceClass,
              relevantAirportHeliport: formData.relevantAirportHeliport,
              laancRequired: formData.laancRequired,
              additionalAuthorizationRequired: formData.additionalAuthorizationRequired,
              knownAirspaceRestrictions: formData.knownAirspaceRestrictions
            }}
            onApply={(field, value) => updateField(field, value)}
            onChecked={({ address, saved }) => { unsavedSiteCheck.current = saved ? null : address; }}
            initialWarning={siteCheckWarning}
            disabled={isFormDisabled}
          />
          <SelectField label="Airspace Classification" value={formData.airspaceClass} options={airspaceClasses} onChange={(value) => updateField('airspaceClass', value)} disabled={isFormDisabled} />
          <TextField label="Relevant Airport / Heliport" value={formData.relevantAirportHeliport} onChange={(value) => updateField('relevantAirportHeliport', value)} disabled={isFormDisabled} placeholder="Airport or heliport name, identifier, or None identified" />
          <SelectField label="LAANC Required" value={formData.laancRequired} options={['No', 'Yes']} onChange={(value) => updateField('laancRequired', value)} disabled={isFormDisabled} />
          <SelectField label="Additional Authorization Required" value={formData.additionalAuthorizationRequired} options={['No', 'Yes']} onChange={(value) => updateField('additionalAuthorizationRequired', value)} disabled={isFormDisabled} />
          <TextField label="Known Airspace Restrictions / TFR Considerations" value={formData.knownAirspaceRestrictions} onChange={(value) => updateField('knownAirspaceRestrictions', value)} disabled={isFormDisabled} placeholder="Preliminary restrictions, TFR considerations, or None identified" />
        </FormSection>

        <FormSection title="Pricing">
          <TextField label="Proposal Amount" type="number" value={formData.proposalAmount} onChange={(value) => updateField('proposalAmount', value)} disabled={isFormDisabled} />
          <TextField label="Payment Terms" value={formData.paymentTerms} onChange={(value) => updateField('paymentTerms', value)} disabled={isFormDisabled} placeholder="Due Upon Completion, Net 15, Net 30" />
          <TextField label="Proposal Valid Until Date" type="date" value={formData.validUntil} onChange={(value) => updateField('validUntil', value)} disabled={isFormDisabled} />
          <SelectField label="Status" value={formData.status} options={proposalStatuses} onChange={(value) => updateField('status', value)} disabled={isFormDisabled} />
        </FormSection>

        <ProposalQualifications
          selected={qualificationSections}
          onChange={setQualificationSections}
          personnel={selectedPersonnel}
          equipment={selectedEquipment}
          clientName={formData.clientName}
          disabled={isFormDisabled}
        />

        <ProposalEquipmentSummary selectedEquipment={selectedEquipment} />

        {selectedEquipment.length === 0 ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert">
            No equipment has been assigned to this proposal. The Equipment section of the generated proposal will contain placeholder content until equipment is selected.
          </p>
        ) : null}

        {error ? (
          <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <button
            type="submit"
            className="min-h-11 w-full rounded-lg bg-brand-700 px-4 py-3 text-sm font-medium text-white transition hover:bg-brand-900 disabled:cursor-not-allowed disabled:bg-slate-400 sm:w-auto sm:py-2"
            disabled={isFormDisabled}
          >
            {isSaving ? 'Saving...' : isEditMode ? 'Update Proposal' : 'Save Proposal'}
          </button>
        </div>
      </form>
    </section>
  );
}



/**
 * Renders the confirmation dialog interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function ConfirmationDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel
}: {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation">
      <div
        aria-labelledby="service-type-change-title"
        aria-modal="true"
        className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl"
        role="dialog"
      >
        <h2 id="service-type-change-title" className="text-lg font-semibold text-brand-900">
          {title}
        </h2>
        <p className="mt-3 text-sm leading-6 text-slate-600">{message}</p>
        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="min-h-11 rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-900"
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function ProposedCrewSelection({ personnel, selected, disabled, isLoading, onAdd, onRemove, onRoleChange }: {
  personnel: ProposedRpic[];
  selected: ProposalPersonnelAssignment[];
  disabled: boolean;
  isLoading: boolean;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  onRoleChange: (id: string, role: string) => void;
}) {
  const selectedIds = new Set(selected.map((item) => item.personnel_id));
  const today = todayIsoDate();
  return (
    <fieldset className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <legend className="px-1 text-base font-semibold text-brand-900">Proposed Crew</legend>
      <p className="mt-2 text-sm text-slate-600">Optional planning-stage staffing. Final operational assignments and authorizations are confirmed after conversion.</p>
      <label className="mt-4 block text-sm font-medium text-slate-700">
        Add from Personnel
        <select className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2" value="" disabled={disabled} onChange={(event) => onAdd(event.target.value)}>
          <option value="">{isLoading ? 'Loading personnel…' : 'Select a person'}</option>
          {personnel.filter((person) => !selectedIds.has(person.id)).map((person) => <option key={person.id} value={person.id}>{person.full_name} — {person.role}{getCrewCredentialLabel(person, today)}</option>)}
        </select>
      </label>
      <div className="mt-4 space-y-3">
        {selected.length === 0 ? <p className="text-sm text-slate-500">No proposed crew selected. This proposal will retain solo wording.</p> : selected.map((assignment) => {
          const person = personnel.find((item) => item.id === assignment.personnel_id);
          const warnings = person ? getCrewCredentialWarnings(person, assignment.proposed_role, today, (date) => formatIsoDate(date)) : [];
          return (
          <div key={assignment.personnel_id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-start justify-between gap-3"><strong className="text-sm text-brand-900">{assignment.personnel_name}</strong><button type="button" className="text-sm font-medium text-red-700" disabled={disabled} onClick={() => onRemove(assignment.personnel_id)}>Remove</button></div>
            <label className="mt-2 block text-sm text-slate-700">Proposed role<select className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2" value={assignment.proposed_role} disabled={disabled} onChange={(event) => onRoleChange(assignment.personnel_id, event.target.value)}>{proposalPersonnelRoles.map((role) => <option key={role}>{role}</option>)}</select></label>
            <p className="mt-2 text-xs text-slate-500"><span className="font-medium">Qualifications / certifications (read-only):</span> {assignment.qualifications_summary || 'None recorded in Personnel.'}</p>
            {warnings.length ? <ul className="mt-2 space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900" role="note">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul> : null}
          </div>
          );
        })}
      </div>
    </fieldset>
  );
}


/**
 * Renders the equipment selection interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function EquipmentSelection({
  equipment,
  selectedEquipment,
  disabled,
  isLoading,
  onAddEquipment,
  onRemoveEquipment,
  onUpdatePurpose
}: {
  equipment: RepositoryEquipment[];
  selectedEquipment: ProposalEquipmentAssignment[];
  disabled: boolean;
  isLoading: boolean;
  onAddEquipment: (equipmentId: string) => void;
  onRemoveEquipment: (equipmentId: string) => void;
  onUpdatePurpose: (equipmentId: string, purpose: string) => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const selectedIds = useMemo(() => new Set(selectedEquipment.map((item) => item.equipment_id)), [selectedEquipment]);
  const filteredEquipment = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return equipment.filter((item) => {
      if (blockedEquipmentStatuses.has(item.status)) return false;
      if (!query) return true;
      return [item.name, item.equipment_type, item.make, item.model, item.status].filter(Boolean).join(' ').toLowerCase().includes(query);
    });
  }, [equipment, searchQuery]);

  return (
    <fieldset className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <legend className="px-1 text-base font-semibold text-brand-900">Proposal Equipment</legend>
      <p className="mt-2 text-sm text-slate-600">Select active equipment from the Equipment repository and document each item’s proposal-specific purpose.</p>
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <input className="w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 sm:text-sm" type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search equipment by name…" disabled={disabled} />
          {isLoading ? <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Loading equipment...</p> : null}
          {!isLoading && filteredEquipment.length === 0 ? <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">No selectable equipment records match your search.</p> : null}
          {filteredEquipment.map((item) => {
            const isSelected = selectedIds.has(item.id);
            return (
              <article key={item.id} className={`rounded-lg border p-3 text-sm ${item.status === 'Available' ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h3 className="font-semibold text-brand-900">{item.name}</h3>
                    <p className="mt-1 text-xs font-medium uppercase tracking-wide text-slate-500">{item.equipment_type} {item.make || item.model ? `• ${[item.make, item.model].filter(Boolean).join(' ')}` : ''}</p>
                    <p className="mt-2 text-xs font-semibold text-slate-700">Status: <span className={item.status === 'Available' ? 'text-emerald-700' : 'text-slate-700'}>{item.status}</span></p>
                    {getEquipmentMaintenanceLabel(item.maintenance_due_date, todayIsoDate()) ? <p className="mt-1 text-xs font-medium text-amber-800">Maintenance overdue (due {formatIsoDate(item.maintenance_due_date)}). This is a reminder only and does not appear on the proposal.</p> : null}
                  </div>
                  <button type="button" className="min-h-11 rounded-lg border border-brand-700 bg-white px-4 py-2 text-sm font-medium text-brand-700 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400" onClick={() => onAddEquipment(item.id)} disabled={disabled || isSelected || !isEquipmentSelectable(item)}>{isSelected ? 'Added' : 'Add'}</button>
                </div>
              </article>
            );
          })}
        </div>
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-brand-900">Selected Equipment</h3>
          {selectedEquipment.length === 0 ? <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600">No equipment selected yet.</p> : null}
          {selectedEquipment.map((item) => (
            <article key={item.equipment_id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-brand-900">{formatEquipmentName(item)}</h4>
                  <p className="mt-1 text-xs font-medium uppercase tracking-wide text-slate-500">{item.equipment_type} • {item.status}</p>
                </div>
                <button type="button" className="min-h-11 rounded-lg px-3 py-2 text-left text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:text-slate-400 sm:text-right" onClick={() => onRemoveEquipment(item.equipment_id)} disabled={disabled}>Remove</button>
              </div>
              <label className="mt-3 block text-sm font-medium text-slate-700">Purpose<textarea className="mt-1 min-h-24 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 sm:text-sm" value={item.purpose} onChange={(event) => onUpdatePurpose(item.equipment_id, event.target.value)} disabled={disabled} /></label>
            </article>
          ))}
        </div>
      </div>
    </fieldset>
  );
}

/**
 * Renders the proposal equipment summary interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function ProposalEquipmentSummary({ selectedEquipment }: { selectedEquipment: ProposalEquipmentAssignment[] }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="text-base font-semibold text-brand-900">Proposal Equipment Summary</h2>
      <p className="mt-2 text-sm text-slate-600">Review selected equipment before saving and generating the proposal PDF.</p>
      {selectedEquipment.length === 0 ? <p className="mt-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">No equipment assigned.</p> : (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500"><th className="py-2 pr-4">Equipment Name</th><th className="py-2 pr-4">Type</th><th className="py-2 pr-4">Purpose</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{selectedEquipment.map((item) => <tr key={item.equipment_id}><td className="py-2 pr-4 font-medium text-brand-900">{item.equipment_name}</td><td className="py-2 pr-4 text-slate-700">{item.equipment_type}</td><td className="py-2 pr-4 text-slate-700">{item.purpose || 'No purpose entered.'}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * Renders the hazard selection interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function HazardSelection({
  serviceType,
  hazardLibrary,
  selectedHazards,
  customHazard,
  disabled,
  onAddLibraryHazard,
  onRemoveHazard,
  onUpdateHazard,
  onCustomHazardChange,
  onAddCustomHazard
}: {
  serviceType: string;
  hazardLibrary: HazardLibraryEntry[];
  selectedHazards: SelectedPreliminaryHazard[];
  customHazard: { hazardName: string; category: string; mitigation: string };
  disabled: boolean;
  onAddLibraryHazard: (hazardId: string) => void;
  onRemoveHazard: (hazardId: string) => void;
  onUpdateHazard: (hazardId: string, value: string) => void;
  onCustomHazardChange: (field: keyof typeof customHazard, value: string) => void;
  onAddCustomHazard: () => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [libraryView, setLibraryView] = useState<'relevant' | 'all'>('relevant');
  const visibleHazards = useMemo(() => getVisibleHazards(hazardLibrary, serviceType, libraryView), [hazardLibrary, serviceType, libraryView]);
  const searchResults = useMemo(() => searchHazards(visibleHazards, searchQuery), [visibleHazards, searchQuery]);
  const selectedHazardIds = useMemo(() => new Set(selectedHazards.map((hazard) => hazard.id)), [selectedHazards]);
  const selectedHazardNames = useMemo(
    () => new Set(selectedHazards.map((hazard) => getSelectedHazardName(hazard).toLowerCase())),
    [selectedHazards]
  );
  const canAddCustomHazard = customHazard.hazardName.trim() && customHazard.category.trim() && customHazard.mitigation.trim();

  return (
    <fieldset className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <legend className="px-1 text-base font-semibold text-brand-900">Proposal Hazard Identification</legend>
      <p className="mt-2 text-sm text-slate-600">
        Review suggested hazards for the selected service type, add any applicable library hazards, and document proposal-specific mitigations. Suggested hazards are not added unless selected.
      </p>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-sm font-semibold text-brand-900">Hazard Library</h3>
              <span className="text-xs font-medium text-slate-500">{serviceType}</span>
            </div>
            <div className="mt-3 inline-flex rounded-lg border border-slate-300 bg-white p-1" aria-label="Hazard library view">
              {(['relevant', 'all'] as const).map((view) => (
                <button key={view} type="button" className={`min-h-10 rounded-md px-3 py-2 text-sm font-medium ${libraryView === view ? 'bg-brand-700 text-white' : 'text-slate-700 hover:bg-slate-50'}`} onClick={() => setLibraryView(view)} disabled={disabled} aria-pressed={libraryView === view}>
                  {view === 'relevant' ? 'Relevant Hazards' : 'All Hazards'}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {libraryView === 'all'
                ? 'The complete available library is shown. Viewing it does not select or change any hazards.'
                : 'Universal hazards and hazards matching this service type are shown here for optional selection.'}
            </p>

            {visibleHazards.length ? (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {visibleHazards.map((hazard) => {
                  const selectedHazard = selectedHazards.find(
                    (entry) => entry.id === hazard.id || getSelectedHazardName(entry).toLowerCase() === hazard.hazard_name.toLowerCase()
                  );

                  return (
                    <label key={hazard.id} className="flex min-h-12 items-start gap-2 rounded-lg bg-white p-3 text-sm text-slate-700">
                      <input
                        className="mt-1 h-5 w-5 rounded border-slate-300 text-brand-700 focus:ring-brand-100"
                        type="checkbox"
                        checked={Boolean(selectedHazard)}
                        onChange={() => (selectedHazard ? onRemoveHazard(selectedHazard.id) : onAddLibraryHazard(hazard.id))}
                        disabled={disabled}
                      />
                      <span>
                        <span className="font-medium text-slate-800">{hazard.hazard_name}</span>
                        <span className="mt-1 block text-xs uppercase tracking-wide text-slate-500">{hazard.category}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <div className="mt-3 rounded-lg border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-600">
                No hazards are available in this view.
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <h3 className="text-sm font-semibold text-brand-900">Search {libraryView === 'relevant' ? 'Relevant Hazards' : 'All Hazards'}</h3>
            <input
              className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 sm:text-sm"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search hazards…"
              disabled={disabled}
            />
            {searchQuery.trim() ? (
              <div className="mt-3 max-h-96 space-y-2 overflow-y-auto pr-1">
                {searchResults.length ? searchResults.map((hazard) => {
                  const isSelected = selectedHazardIds.has(hazard.id) || selectedHazardNames.has(hazard.hazard_name.toLowerCase());

                  return (
                    <div key={hazard.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <p className="font-semibold text-brand-900">{hazard.hazard_name}</p>
                          <p className="mt-1 text-xs font-medium uppercase tracking-wide text-slate-500">{hazard.category}</p>
                          <p className="mt-2 line-clamp-3 text-slate-600">{hazard.default_mitigation}</p>
                        </div>
                        <button
                          type="button"
                          className="min-h-11 rounded-lg border border-brand-700 bg-white px-4 py-2 text-sm font-medium text-brand-700 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400"
                          onClick={() => onAddLibraryHazard(hazard.id)}
                          disabled={disabled || isSelected}
                        >
                          {isSelected ? 'Added' : 'Add'}
                        </button>
                      </div>
                    </div>
                  );
                }) : (
                  <p className="rounded-lg border border-dashed border-slate-300 bg-white p-3 text-sm text-slate-600">No hazards match your search.</p>
                )}
              </div>
            ) : null}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <h3 className="text-sm font-semibold text-brand-900">Custom Hazard</h3>
            <p className="mt-1 text-xs text-slate-600">Custom hazards attach only to this proposal and are not added to the master library.</p>
            <div className="mt-3 grid gap-3">
              <input
                className="w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 sm:text-sm"
                type="text"
                value={customHazard.hazardName}
                onChange={(event) => onCustomHazardChange('hazardName', event.target.value)}
                placeholder="Hazard Name"
                disabled={disabled}
              />
              <input
                className="w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 sm:text-sm"
                type="text"
                value={customHazard.category}
                onChange={(event) => onCustomHazardChange('category', event.target.value)}
                placeholder="Category"
                disabled={disabled}
              />
              <textarea
                className="min-h-24 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 sm:text-sm"
                value={customHazard.mitigation}
                onChange={(event) => onCustomHazardChange('mitigation', event.target.value)}
                placeholder="Mitigation"
                disabled={disabled}
              />
              <button
                type="button"
                className="min-h-11 rounded-lg border border-brand-700 bg-white px-4 py-3 text-sm font-medium text-brand-700 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400 sm:w-fit"
                onClick={onAddCustomHazard}
                disabled={disabled || !canAddCustomHazard}
              >
                Add Custom Hazard
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-brand-900">Selected Proposal Hazards</h3>
          {selectedHazards.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600">
              No hazards selected yet. Select suggested hazards, search the library, or add a custom hazard.
            </div>
          ) : null}

          {selectedHazards.map((hazard) => {
            const defaultMitigation = hazardLibrary.find((libraryHazard) => libraryHazard.id === hazard.id)?.default_mitigation ?? hazard.mitigation;

            return (
              <article key={hazard.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-brand-900">{getSelectedHazardName(hazard)}</h4>
                  <p className="mt-1 text-xs font-medium uppercase tracking-wide text-slate-500">
                    {hazard.category} • {hazard.source === 'custom' ? 'Custom' : 'Library'}
                  </p>
                </div>
                <button
                  type="button"
                  className="min-h-11 rounded-lg px-3 py-2 text-left text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:text-slate-400 sm:text-right"
                  onClick={() => onRemoveHazard(hazard.id)}
                  disabled={disabled}
                >
                  Remove
                </button>
              </div>
              <div className="mt-3 rounded-lg bg-white p-3 text-sm text-slate-700">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Default mitigation</p>
                <p className="mt-1 whitespace-pre-wrap">{defaultMitigation}</p>
              </div>
              <label className="mt-3 block text-sm font-medium text-slate-700">
                Editable Mitigation
                <textarea
                  className="mt-1 min-h-28 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 sm:text-sm"
                  value={hazard.mitigation}
                  onChange={(event) => onUpdateHazard(hazard.id, event.target.value)}
                  disabled={disabled}
                />
              </label>
              </article>
            );
          })}
        </div>
      </div>
    </fieldset>
  );
}


/**
 * Implements form section for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <legend className="px-1 text-base font-semibold text-brand-900">{title}</legend>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

/**
 * Renders the text field interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function TextField({
  label,
  value,
  onChange,
  disabled,
  type = 'text',
  required = false,
  placeholder
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  type?: string;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <input
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        required={required}
        placeholder={placeholder}
        step={type === 'number' ? '0.01' : undefined}
      />
    </label>
  );
}

/**
 * Renders the text area field interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function TextAreaField({
  label,
  value,
  onChange,
  disabled,
  helperText
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  helperText?: string;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
      {label}
      {helperText ? <span className="mt-1 block text-xs font-normal text-slate-500">{helperText}</span> : null}
      <textarea
        className="mt-1 min-h-28 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
    </label>
  );
}

/**
 * Renders the select field interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function SelectField({
  label,
  value,
  options,
  onChange,
  disabled
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <select
        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 sm:py-2 sm:text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}
