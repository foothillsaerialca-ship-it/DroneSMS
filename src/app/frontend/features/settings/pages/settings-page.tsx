/**
 * File purpose: Implements the settings page application page, including its presentation, state, validation, and service interactions.
 * Fallback/error behavior: optional data uses module-defined defaults; service and browser failures are surfaced to callers or page error state.
 * Known issues: see docs/documentation.md for audit findings that affect this module or its verification path.
 */
import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { validateImageUpload } from '../../../lib/file-validation';
import { DEFAULT_SERVICE_COMMITMENT, invalidateOrganizationSettingsCache } from '../lib/organization-settings';
import { serviceTypes } from '../../jobs/lib/workflow-types';
import { useAuth } from '../../auth/components/use-auth';
import { LegalDocumentViewer, type LegalDocumentKind } from '../../legal/legal-documents';
import {
  DEFAULT_EMERGENCY_PROCEDURES_SUMMARY,
  DEFAULT_HAZARD_REPORTING_STATEMENT,
  DEFAULT_STOP_WORK_AUTHORITY_STATEMENT,
  defaultSmsValue,
} from "../lib/sms-defaults";

// Requires a www-prefixed website, with optional http:// or https:// and a standard domain suffix.
/**
 * Purpose: Defines the domain format data contract used by the settings page module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type DomainFormat = `www.${string}.${string}`;
/**
 * Purpose: Defines the flexible url data contract used by the settings page module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type FlexibleUrl =
  DomainFormat | `https://${DomainFormat}` | `http://${DomainFormat}`;

/**
 * Determines is valid flexible url for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function isValidFlexibleUrl(url: string): url is FlexibleUrl {
  const trimmedUrl = url.trim();
  if (!trimmedUrl) return true;

  const urlRegex =
    /^(?:(?:https?:\/\/)?www\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?:\/[^\s]*)?)$/i;
  return urlRegex.test(trimmedUrl);
}

/**
 * Purpose: Defines the settings form data contract used by the settings page module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type SettingsForm = {
  companyName: string;
  phoneNumber: string;
  emailAddress: string;
  websiteUrl: string;
  physicalAddress: string;
  primaryContact: string;
  companyStatement: string;
  primaryServiceType: string;
  isLicensed: string;
  isInsured: string;
  isBonded: string;
  defaultPaymentTerms: string;
  serviceCommitment: string;
  includePaymentTermsInProposal: string;
  includeServiceCommitmentInProposal: string;
  includeCompanyCredentialsInProposal: string;
  includeMaterialsUsedInProposal: string;
  safetyManager: string;
  stopWorkAuthorityStatement: string;
  hazardReportingStatement: string;
  emergencyProceduresSummary: string;
  logoPath: string;
  logoUrl: string;
};

/**
 * Purpose: Defines the editable section data contract used by the settings page module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type EditableSection = "organization" | "safety";

const organizationProjection = 'id, name, phone_number, email_address, website_url, physical_address, primary_contact, company_statement, primary_service_type, is_licensed, is_insured, is_bonded, default_payment_terms, service_commitment, include_payment_terms_in_proposal, include_service_commitment_in_proposal, include_company_credentials_in_proposal, include_materials_used_in_proposal, safety_manager, stop_work_authority_statement, hazard_reporting_statement, emergency_procedures_summary, logo_path, logo_url';

/**
 * Purpose: Provides the stable default shape for empty settings form in the settings page workflow.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const emptySettingsForm: SettingsForm = {
  companyName: '',
  phoneNumber: '',
  emailAddress: '',
  websiteUrl: '',
  physicalAddress: '',
  primaryContact: '',
  companyStatement: '',
  primaryServiceType: '',
  isLicensed: 'No',
  isInsured: 'No',
  isBonded: 'No',
  defaultPaymentTerms: '',
  serviceCommitment: DEFAULT_SERVICE_COMMITMENT,
  includePaymentTermsInProposal: "Yes",
  includeServiceCommitmentInProposal: "Yes",
  includeCompanyCredentialsInProposal: "Yes",
  includeMaterialsUsedInProposal: "Yes",
  safetyManager: "",
  stopWorkAuthorityStatement: "",
  hazardReportingStatement: "",
  emergencyProceduresSummary: "",
  logoPath: "",
  logoUrl: "",
};

/**
 * Purpose: Stores the shared organization fields structure used by the settings page module.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
const organizationFields = [
  {
    key: "companyName",
    label: "Company Name",
    type: "text",
    autoComplete: "organization",
  },
  {
    key: "phoneNumber",
    label: "Phone Number",
    type: "tel",
    autoComplete: "tel",
  },
  {
    key: "emailAddress",
    label: "Email Address",
    type: "email",
    autoComplete: "email",
  },
  { key: "websiteUrl", label: "Website", type: "text", autoComplete: "url" },
  {
    key: "physicalAddress",
    label: "Physical Address",
    type: "text",
    autoComplete: "street-address",
  },
  {
    key: "primaryContact",
    label: "Primary Contact",
    type: "text",
    autoComplete: "name",
  },
  {
    key: "companyStatement",
    label: "Company Statement",
    type: "textarea",
    autoComplete: "off",
  },
  {
    key: "defaultPaymentTerms",
    label: "Default Payment Terms",
    type: "text",
    autoComplete: "off",
  },
  {
    key: "serviceCommitment",
    label: "Service Commitment",
    type: "textarea",
    autoComplete: "off",
  },
] as const;

/**
 * Computes get error message for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  // Supabase returns query errors as plain objects, not Error instances.
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' && error.message) return error.message;
  return fallback;
}

/**
 * Computes normalize settings for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function normalizeSettings(
  organization: Record<string, unknown> | null | undefined,
): SettingsForm {
  return {
    companyName: String(organization?.name ?? ''),
    phoneNumber: String(organization?.phone_number ?? ''),
    emailAddress: String(organization?.email_address ?? ''),
    websiteUrl: String(organization?.website_url ?? ''),
    physicalAddress: String(organization?.physical_address ?? ''),
    primaryContact: String(organization?.primary_contact ?? ''),
    companyStatement: String(organization?.company_statement ?? ''),
    primaryServiceType: String(organization?.primary_service_type ?? ''),
    isLicensed: organization?.is_licensed ? 'Yes' : 'No',
    isInsured: organization?.is_insured ? 'Yes' : 'No',
    isBonded: organization?.is_bonded ? 'Yes' : 'No',
    defaultPaymentTerms: String(organization?.default_payment_terms ?? ''),
    serviceCommitment: String(organization?.service_commitment ?? organization?.warranty ?? DEFAULT_SERVICE_COMMITMENT),
    includePaymentTermsInProposal: organization?.include_payment_terms_in_proposal === false ? 'No' : 'Yes',
    includeServiceCommitmentInProposal: organization?.include_service_commitment_in_proposal === false ? 'No' : 'Yes',
    includeCompanyCredentialsInProposal: organization?.include_company_credentials_in_proposal === false ? 'No' : 'Yes',
    includeMaterialsUsedInProposal: organization?.include_materials_used_in_proposal === false ? 'No' : 'Yes',
    safetyManager: String(organization?.safety_manager ?? ''),
    stopWorkAuthorityStatement: defaultSmsValue(organization?.stop_work_authority_statement, DEFAULT_STOP_WORK_AUTHORITY_STATEMENT),
    hazardReportingStatement: defaultSmsValue(organization?.hazard_reporting_statement, DEFAULT_HAZARD_REPORTING_STATEMENT),
    emergencyProceduresSummary: defaultSmsValue(organization?.emergency_procedures_summary, DEFAULT_EMERGENCY_PROCEDURES_SUMMARY),
    logoPath: String(organization?.logo_path ?? ''),
    logoUrl: String(organization?.logo_url ?? '')
  };
}

/**
 * Implements display value for this module.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function displayValue(value: string) {
  return value.trim() || "Not provided";
}

/**
 * Computes build logo path for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildLogoPath(organizationId: string, mimeType: string) {
  const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
  return `${organizationId}/logo-${crypto.randomUUID()}.${extension}`;
}

/**
 * Implements field display for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function FieldDisplay({ label, value }: { label: string; value: string }) {
  const isEmpty = !value.trim();

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </dt>
      <dd
        className={`mt-1 whitespace-pre-wrap text-sm ${isEmpty ? "text-slate-400" : "text-slate-800"}`}
      >
        {displayValue(value)}
      </dd>
    </div>
  );
}

/**
 * Renders the settings input interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function SettingsInput({
  label,
  name,
  value,
  type,
  autoComplete,
  disabled,
  onChange,
}: {
  label: string;
  name: keyof SettingsForm;
  value: string;
  type: "text" | "email" | "tel" | "url" | "textarea";
  autoComplete?: string;
  disabled: boolean;
  onChange: (name: keyof SettingsForm, value: string) => void;
}) {
  const baseClass =
    "mt-1 w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 disabled:text-slate-500 sm:py-2 sm:text-sm";

  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      {type === "textarea" ? (
        <textarea
          className={`${baseClass} min-h-28 resize-y`}
          value={value}
          onChange={(event) => onChange(name, event.target.value)}
          autoComplete={autoComplete}
          disabled={disabled}
        />
      ) : (
        <input
          className={baseClass}
          type={type}
          value={value}
          onChange={(event) => onChange(name, event.target.value)}
          autoComplete={autoComplete}
          disabled={disabled}
        />
      )}
    </label>
  );
}

/**
 * Renders the checkbox field interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function CheckboxField({
  label,
  name,
  value,
  disabled,
  onChange,
}: {
  label: string;
  name: keyof SettingsForm;
  value: string;
  disabled: boolean;
  onChange: (name: keyof SettingsForm, value: string) => void;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700">
      <input
        className="h-5 w-5 rounded border-slate-300 text-brand-700 focus:ring-brand-100"
        type="checkbox"
        checked={value === "Yes"}
        onChange={(event) =>
          onChange(name, event.target.checked ? "Yes" : "No")
        }
        disabled={disabled}
      />
      {label}
    </label>
  );
}

/**
 * Renders the settings interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
export function SettingsPage() {
  const { session } = useAuth();
  const [legalDocument, setLegalDocument] = useState<LegalDocumentKind | null>(null);
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsForm>(emptySettingsForm);
  const [draft, setDraft] = useState<SettingsForm>(emptySettingsForm);
  const [editingSection, setEditingSection] = useState<EditableSection | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const currentLogoUrl =
    settings.logoUrl ||
    (settings.logoPath
      ? supabase.storage
          .from("organization-logos")
          .getPublicUrl(settings.logoPath).data.publicUrl
      : "");

  useEffect(() => {
    let isMounted = true;

    /**
     * Performs load settings for the surrounding workflow.
     * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
     */
    async function loadSettings() {
      if (!session?.user.id) return;

      setIsLoading(true);
      setError(null);
      setMessage(null);

      try {
        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("organization_id")
          .eq("id", session.user.id)
          .maybeSingle();

        if (profileError) throw profileError;
        if (!profile?.organization_id)
          throw new Error(
            "Company setup is required before settings can be edited.",
          );

        const { data: organization, error: organizationError } = await supabase
          .from("organizations")
          .select(
            organizationProjection
          )
          .eq("id", profile.organization_id)
          .maybeSingle();

        if (organizationError) throw organizationError;
        if (!organization)
          throw new Error("Unable to find your organization settings.");

        if (!isMounted) return;

        const normalizedSettings = normalizeSettings(organization);
        setOrganizationId(organization.id as string);
        setSettings(normalizedSettings);
        setDraft(normalizedSettings);
      } catch (loadError) {
        if (!isMounted) return;
        setError(getErrorMessage(loadError, "Unable to load settings."));
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    void loadSettings();

    return () => {
      isMounted = false;
    };
  }, [session?.user.id]);

  /**
   * Handles begin edit while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function beginEdit(section: EditableSection) {
    setDraft(settings);
    setEditingSection(section);
    setMessage(null);
    setError(null);
  }

  /**
   * Handles cancel edit while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function cancelEdit() {
    setDraft(settings);
    setEditingSection(null);
    setError(null);
    setMessage(null);
  }

  /**
   * Handles update draft while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  function updateDraft(name: keyof SettingsForm, value: string) {
    setDraft((currentDraft) => ({ ...currentDraft, [name]: value }));
  }

  /**
   * Handles save while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingSection) return;

    const companyName = draft.companyName.trim();
    const websiteUrl = draft.websiteUrl.trim();

    if (editingSection === "organization" && !companyName) {
      setError("Company name is required.");
      return;
    }

    if (
      editingSection === "organization" &&
      websiteUrl &&
      !isValidFlexibleUrl(websiteUrl)
    ) {
      setError(
        "Website must start with www and may optionally use http:// or https://, for example www.example.com or https://www.example.com.",
      );
      return;
    }

    // Both editable sections update the organization row.
    if (!organizationId) return;

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      let updatedSettings = draft;

      {
        const changes =
          editingSection === "organization"
            ? {
                name: companyName,
                phone_number: draft.phoneNumber.trim() || null,
                email_address: draft.emailAddress.trim() || null,
                website_url: websiteUrl || null,
                physical_address: draft.physicalAddress.trim() || null,
                primary_contact: draft.primaryContact.trim() || null,
                company_statement: draft.companyStatement.trim() || null,
                primary_service_type: draft.primaryServiceType || null,
                is_licensed: draft.isLicensed === 'Yes',
                is_insured: draft.isInsured === 'Yes',
                is_bonded: draft.isBonded === 'Yes',
                default_payment_terms: draft.defaultPaymentTerms.trim() || null,
                service_commitment: draft.serviceCommitment.trim() || null,
                include_payment_terms_in_proposal:
                  draft.includePaymentTermsInProposal === "Yes",
                include_service_commitment_in_proposal:
                  draft.includeServiceCommitmentInProposal === "Yes",
                include_company_credentials_in_proposal:
                  draft.includeCompanyCredentialsInProposal === "Yes",
                include_materials_used_in_proposal:
                  draft.includeMaterialsUsedInProposal === "Yes",
                updated_at: new Date().toISOString(),
              }
            : {
                safety_manager: draft.safetyManager.trim() || null,
                stop_work_authority_statement:
                  draft.stopWorkAuthorityStatement.trim() || null,
                hazard_reporting_statement:
                  draft.hazardReportingStatement.trim() || null,
                emergency_procedures_summary:
                  draft.emergencyProceduresSummary.trim() || null,
                updated_at: new Date().toISOString(),
              };

        const { data, error: updateError } = await supabase
          .from("organizations")
          .update(changes)
          .eq("id", organizationId)
          .select(
            organizationProjection
          )
          .single();

        if (updateError) throw updateError;

        updatedSettings = normalizeSettings(data);
      }

      setSettings(updatedSettings);
      setDraft(updatedSettings);
      invalidateOrganizationSettingsCache();
      setEditingSection(null);
      setMessage("Settings saved.");
    } catch (saveError) {
      setError(getErrorMessage(saveError, "Unable to save settings."));
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * Handles logo change while keeping the feature state consistent.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  async function handleLogoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file || !organizationId) return;

    setIsUploadingLogo(true);
    setError(null);
    setMessage(null);

    let uploadedLogoPath: string | null = null;
    try {
      const validatedImage = await validateImageUpload(file, {
        maxBytes: 5 * 1024 * 1024,
        maxPixels: 20_000_000,
      });
      const logoPath = buildLogoPath(organizationId, validatedImage.mimeType);
      const { error: uploadError } = await supabase.storage
        .from("organization-logos")
        .upload(logoPath, file, {
          cacheControl: "3600",
          contentType: validatedImage.mimeType,
          upsert: false,
        });

      if (uploadError) throw uploadError;
      uploadedLogoPath = logoPath;

      const { data: publicUrlData } = supabase.storage
        .from("organization-logos")
        .getPublicUrl(logoPath);
      const logoUrl = publicUrlData.publicUrl;

      let updateQuery = supabase
        .from("organizations")
        .update({
          logo_path: logoPath,
          logo_url: logoUrl,
          updated_at: new Date().toISOString(),
        })
        .eq("id", organizationId);
      updateQuery = settings.logoPath
        ? updateQuery.eq('logo_path', settings.logoPath)
        : updateQuery.is('logo_path', null);
      const { data, error: updateError } = await updateQuery.select(
          organizationProjection
        )
        .single();

      if (updateError) throw updateError;

      const updatedSettings = normalizeSettings(data);
      setSettings(updatedSettings);
      setDraft((currentDraft) => ({ ...currentDraft, logoPath: updatedSettings.logoPath, logoUrl: updatedSettings.logoUrl }));
      invalidateOrganizationSettingsCache();
      uploadedLogoPath = null;
      const previousLogoPath = settings.logoPath;
      if (previousLogoPath && previousLogoPath !== logoPath && previousLogoPath.startsWith(`${organizationId}/`)) {
        const { error: removeError } = await supabase.storage.from('organization-logos').remove([previousLogoPath]);
        if (removeError) {
          setError('Logo updated, but its previous stored file could not be deleted.');
          return;
        }
      }
      setMessage('Logo updated.');
    } catch (logoError) {
      if (uploadedLogoPath)
        await supabase.storage
          .from("organization-logos")
          .remove([uploadedLogoPath]);
      setError(getErrorMessage(logoError, "Unable to upload logo."));
    } finally {
      setIsUploadingLogo(false);
    }
  }

  /**
   * Removes the organization's current logo reference and, when safely scoped, its storage object.
   * Fallback/error behavior: The reference remains cleared if storage cleanup fails, and the retained object is reported to the user.
   */
  async function handleLogoRemove() {
    if (!organizationId || !currentLogoUrl) return;
    if (!window.confirm('Remove the organization logo?')) return;

    const logoPath = settings.logoPath;
    const canDeleteLogoObject = Boolean(logoPath) && logoPath.startsWith(`${organizationId}/`);

    setIsUploadingLogo(true);
    setError(null);
    setMessage(null);

    try {
      let updateQuery = supabase
        .from('organizations')
        .update({ logo_path: null, logo_url: null, updated_at: new Date().toISOString() })
        .eq('id', organizationId);

      updateQuery = logoPath ? updateQuery.eq('logo_path', logoPath) : updateQuery.eq('logo_url', settings.logoUrl);

      const { data, error: updateError } = await updateQuery
        .select(
          organizationProjection
        )
        .single();

      if (updateError) throw updateError;

      const updatedSettings = normalizeSettings(data);
      setSettings(updatedSettings);
      setDraft((currentDraft) => ({ ...currentDraft, logoPath: updatedSettings.logoPath, logoUrl: updatedSettings.logoUrl }));
      invalidateOrganizationSettingsCache();

      if (canDeleteLogoObject) {
        const { error: removeError } = await supabase.storage.from('organization-logos').remove([logoPath]);
        if (removeError) {
          setError('Logo removed, but its stored file could not be deleted.');
          return;
        }
      }

      setMessage('Logo removed.');
    } catch (logoError) {
      setError(getErrorMessage(logoError, 'Unable to remove logo.'));
    } finally {
      setIsUploadingLogo(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-medium uppercase tracking-wide text-brand-700">
              Settings
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-brand-900">
              Organization Settings
            </h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              className="rounded-lg border border-brand-700 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"
              to="/settings/members"
            >
              Members
            </Link>
            <Link
              className="rounded-lg border border-brand-700 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"
              to="/settings/account"
            >
              Account Settings
            </Link>
          </div>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Manage company details, organization-level configuration, and
          branding.
        </p>
      </div>

      {error ? (
        <p
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      {message ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {message}
        </p>
      ) : null}

      {isLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 shadow-sm">
          Loading settings...
        </div>
      ) : (
        <>
          <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="bg-slate-50 px-4 py-6 sm:px-6">
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                {currentLogoUrl ? (
                  <img
                    className="h-24 w-full rounded-lg object-contain"
                    src={currentLogoUrl}
                    alt={`${settings.companyName || "Organization"} logo`}
                  />
                ) : (
                  <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-sm text-slate-500">
                    No logo uploaded
                  </div>
                )}
              </div>
              {editingSection === "organization" && (
                <>
                  <label className="mt-3 block">
                    <span className="sr-only">Upload organization logo</span>
                    <input
                      className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-700 file:px-4 file:py-3 file:text-sm file:font-medium file:text-white hover:file:bg-brand-800 disabled:cursor-not-allowed disabled:file:bg-slate-400"
                      type="file"
                      accept="image/*"
                      onChange={handleLogoChange}
                      disabled={isUploadingLogo || !organizationId}
                    />
                  </label>
                  {currentLogoUrl ? (
                    <button
                      type="button"
                      className="mt-3 min-h-11 rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:text-slate-400"
                      onClick={() => void handleLogoRemove()}
                      disabled={isUploadingLogo || !organizationId}
                    >
                      Remove logo
                    </button>
                  ) : null}
                  <p className="mt-2 text-xs text-slate-500">{isUploadingLogo ? 'Uploading logo...' : 'For best results, upload a square or horizontal logo with a transparent or white background. PNG recommended. Choosing a new image replaces the current logo.'}</p>
                </>
              )}
            </div>

            <div className="border-t border-slate-200 px-4 py-4 sm:px-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-brand-900">
                    Organization
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Company details and statement.
                  </p>
                </div>
                {editingSection !== "organization" ? (
                  <button
                    type="button"
                    className="rounded-lg border border-brand-700 px-3 py-2 text-sm font-medium text-brand-700 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400"
                    onClick={() => beginEdit("organization")}
                    disabled={Boolean(editingSection)}
                  >
                    Edit
                  </button>
                ) : null}
              </div>

              {editingSection === "organization" ? (
                <form className="mt-4" onSubmit={handleSave}>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {organizationFields.map((field) => (
                      <div
                        key={field.key}
                        className={
                          field.key === "companyStatement" ||
                          field.key === "serviceCommitment"
                            ? "sm:col-span-2"
                            : ""
                        }
                      >
                        <SettingsInput
                          label={field.label}
                          name={field.key}
                          value={draft[field.key]}
                          type={field.type}
                          autoComplete={field.autoComplete}
                          disabled={isSaving}
                          onChange={updateDraft}
                        />
                      </div>
                    ))}
                    <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                      Primary Service Type
                      <select
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 disabled:text-slate-500 sm:py-2 sm:text-sm"
                        value={draft.primaryServiceType}
                        onChange={(event) => updateDraft('primaryServiceType', event.target.value)}
                        disabled={isSaving}
                      >
                        <option value="">Not set</option>
                        {serviceTypes.map((serviceType) => <option key={serviceType} value={serviceType}>{serviceType}</option>)}
                      </select>
                      <span className="mt-1 block text-xs font-normal text-slate-500">Used as the default service type when creating a new job. You can change it for any individual job.</span>
                    </label>
                    <div className="sm:col-span-2">
                      <p className="text-sm font-medium text-slate-700">
                        Company Credentials
                      </p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-3">
                        <CheckboxField
                          label="Licensed"
                          name="isLicensed"
                          value={draft.isLicensed}
                          disabled={isSaving}
                          onChange={updateDraft}
                        />
                        <CheckboxField
                          label="Insured"
                          name="isInsured"
                          value={draft.isInsured}
                          disabled={isSaving}
                          onChange={updateDraft}
                        />
                        <CheckboxField
                          label="Bonded"
                          name="isBonded"
                          value={draft.isBonded}
                          disabled={isSaving}
                          onChange={updateDraft}
                        />
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <p className="text-sm font-medium text-slate-700">
                        Proposal Inclusion Controls
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Suppress optional proposal sections even when settings
                        or assigned materials are available.
                      </p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <CheckboxField
                          label="Include Payment Terms in Proposal"
                          name="includePaymentTermsInProposal"
                          value={draft.includePaymentTermsInProposal}
                          disabled={isSaving}
                          onChange={updateDraft}
                        />
                        <CheckboxField
                          label="Include Service Commitment in Proposal"
                          name="includeServiceCommitmentInProposal"
                          value={draft.includeServiceCommitmentInProposal}
                          disabled={isSaving}
                          onChange={updateDraft}
                        />
                        <CheckboxField
                          label="Include Company Credentials in Proposal"
                          name="includeCompanyCredentialsInProposal"
                          value={draft.includeCompanyCredentialsInProposal}
                          disabled={isSaving}
                          onChange={updateDraft}
                        />
                        <CheckboxField
                          label="Include Materials Used in Proposal"
                          name="includeMaterialsUsedInProposal"
                          value={draft.includeMaterialsUsedInProposal}
                          disabled={isSaving}
                          onChange={updateDraft}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <button
                      type="submit"
                      className="min-h-11 rounded-lg bg-brand-700 px-3 py-3 text-sm font-medium text-white transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:bg-slate-400 sm:py-2"
                      disabled={isSaving}
                    >
                      {isSaving ? "Saving..." : "Save"}
                    </button>
                    <button
                      type="button"
                      className="min-h-11 rounded-lg border border-slate-300 px-3 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400 sm:py-2"
                      onClick={cancelEdit}
                      disabled={isSaving}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {organizationFields.map((field) => (
                    <div
                      key={field.key}
                      className={
                        field.key === "companyStatement" ||
                        field.key === "serviceCommitment"
                          ? "sm:col-span-2"
                          : ""
                      }
                    >
                      <FieldDisplay
                        label={field.label}
                        value={settings[field.key]}
                      />
                    </div>
                  ))}
                  <div className="sm:col-span-2">
                    <FieldDisplay label="Primary Service Type" value={settings.primaryServiceType} />
                  </div>
                  <div className="sm:col-span-2">
                    <FieldDisplay label="Company Credentials" value={[settings.isLicensed === 'Yes' ? 'Licensed' : '', settings.isInsured === 'Yes' ? 'Insured' : '', settings.isBonded === 'Yes' ? 'Bonded' : ''].filter(Boolean).join(' • ')} />
                    <FieldDisplay label="Proposal Inclusion Controls" value={[settings.includePaymentTermsInProposal === 'Yes' ? 'Payment Terms' : '', settings.includeServiceCommitmentInProposal === 'Yes' ? 'Service Commitment' : '', settings.includeCompanyCredentialsInProposal === 'Yes' ? 'Company Credentials' : '', settings.includeMaterialsUsedInProposal === 'Yes' ? 'Materials Used' : ''].filter(Boolean).join(' • ')} />
                  </div>
                </dl>
              )}
            </div>
          </article>
        </>
      )}
      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-semibold text-brand-900">Legal Documents</h2>
        <p className="mt-1 text-sm text-slate-600">Review the current Privacy Policy and Terms of Service at any time.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" className="min-h-11 rounded-lg border border-brand-700 px-4 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50" onClick={() => setLegalDocument('privacy')}>View Privacy Policy</button>
          <button type="button" className="min-h-11 rounded-lg border border-brand-700 px-4 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50" onClick={() => setLegalDocument('terms')}>View Terms of Service</button>
        </div>
      </article>
      {legalDocument ? <LegalDocumentViewer initialDocument={legalDocument} onClose={() => setLegalDocument(null)} /> : null}
    </section>
  );
}
