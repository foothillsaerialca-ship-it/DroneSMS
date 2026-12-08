/**
 * File purpose: Provides proposal pdf domain utilities and service adapters shared by the application.
 * Fallback/error behavior: optional data uses module-defined defaults; service and browser failures are surfaced to callers or page error state.
 * Known issues: see docs/documentation.md for audit findings that affect this module or its verification path.
 */
import { supabase } from '@frontend/lib/supabase';
import {
  normalizeProposalEquipment,
  normalizeProposalPersonnel
} from '@frontend/features/jobs/lib/workflow-types';
import { saveGeneratedDocument } from '@frontend/features/jobs/lib/generated-documents';
import { buildReadinessPacketRows, resolveReadinessApproverIdentity, type OperationReadinessRecord } from '@frontend/features/jobs/lib/operation-readiness';
import {
  getOrganizationLogoUrl,
  loadOrganizationSettingsById,
  type OrganizationSettings,
} from '@frontend/features/settings/lib/organization-settings';
import {
  getSelectedHazardName,
  normalizeSelectedHazards,
} from '@frontend/features/safety/lib/preliminary-hazard-library';
import { getProposalScopeDefaults } from '@frontend/features/jobs/lib/proposal-scope';
import { buildPreflightPacketRows } from '@frontend/features/preflight/lib/preflight-checklist';
import { buildProposalPersonnelLanguage, resolveProposalRpic, type ProposalOperationalPersonnel } from '@frontend/features/jobs/lib/proposal-language';
import { containImage, type ImageBounds } from '@frontend/features/jobs/lib/organization-logo-layout';
import { packetBriefRows, type PacketBriefRows } from '@frontend/features/site-intel/lib/packet-brief-rows';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { PACKET_DISCLAIMER, PACKET_DISCLAIMER_HEADING } from '@frontend/features/jobs/lib/packet-disclaimer';
import { crewTrainingRows, type Qualification, type TrainingRecord } from '@frontend/features/personnel/lib/training';
import { formatDuration } from '@frontend/features/jobs/lib/flight-log';
import { postIncidentSummary } from '@frontend/features/jobs/lib/post-incident-checklist';
import { type AdditionalInsured, authorizationState, formatMoney, INSURANCE_CERTIFICATE_BUCKET, type InsurancePolicy, insuranceForJob, localToday } from '@frontend/features/compliance/lib/authorizations';
import {
  buildQualificationSections,
  certificatesToAppend,
  normalizeQualificationSections,
  type QualificationSectionKey,
} from '@frontend/features/jobs/lib/bid-qualifications';
import { loadBidQualificationData } from '@frontend/features/jobs/lib/bid-qualifications-data';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 54;
const NAVY = '#0E1622';
const BLUE = '#2D6FD2';
const LIGHT_BLUE = '#EAF1FB';
const SOFT_PANEL = '#F8FAFD';
const GRAY = '#5B6470';
const LIGHT_GRAY = '#D9DEE5';
const ZEBRA = '#F4F7FB';
const WHITE = '#FFFFFF';
const PLACEHOLDER = 'To be confirmed during planning.';
const PANEL_OPACITY = 0.72;
const TABLE_ROW_OPACITY = 0.34;
const TOTAL_ROW_OPACITY = 0.48;
const WATERMARK_OPACITY = 0.03;
const SECTION_HEADER_TOP_PADDING = 8;
const SECTION_HEADER_LINE_GAP = 24;
const SECTION_HEADER_TITLE_SIZE = 12.5;
const SECTION_HEADER_TITLE_BASELINE_OFFSET = 14.4;
const SECTION_HEADER_BOTTOM_GAP = 14;
const SECTION_SUBTITLE_GAP = 0;
const SECTION_SUBTITLE_BOTTOM_GAP = 8;
const COMPANY_HEADER_RESERVED_HEIGHT = 68;
const COMPANY_HEADER_CONTENT_GAP = 18;
const CONTENT_START_Y = PAGE_HEIGHT - COMPANY_HEADER_RESERVED_HEIGHT - COMPANY_HEADER_CONTENT_GAP;


/**
 * Purpose: Defines the proposal document kind data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
export type ProposalDocumentKind = 'proposal' | 'operational-packet';

/**
 * Purpose: Defines the ordered document types used for UI choices and workflow decisions in proposal pdf.
 * Fallback/error behavior: Empty or missing collections use the owning workflow default; external persisted values are normalized by the consuming function where supported.
 * Known limitation: Persisted values outside this structure may require legacy normalization before they can be selected or displayed.
 */
export const documentTypes: Record<ProposalDocumentKind, { label: string; implemented: boolean }> = {
  proposal: { label: 'Proposal PDF', implemented: true },
  'operational-packet': { label: 'Operational Packet PDF', implemented: false },
};

/**
 * Purpose: Represents proposal pdf record data read, written, or rendered by the proposal pdf workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type ProposalPdfRecord = {
  id: string;
  organization_id: string;
  user_id: string;
  proposal_number: string | null;
  proposal_name: string | null;
  client_name: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  service_type: string | null;
  site_address: string | null;
  description: string | null;
  deliverables: string | null;
  exclusions: string | null;
  proposed_rpic: string | null;
  proposed_rpic_id: string | null;
  converted_job_id: string | null;
  proposed_crew: string | null;
  proposed_aircraft: string | null;
  proposed_rpic_name: string | null;
  proposed_rpic_credentials: string | null;
  proposed_rpic_bio: string | null;
  airspace_class: string | null;
  relevant_airport_heliport: string | null;
  known_airspace_restrictions: string | null;
  laanc_required: boolean | null;
  additional_authorization_required: boolean | null;
  hazard: string | null;
  proposed_mitigation: string | null;
  hazard_assessment: unknown;
  proposal_equipment: unknown;
  proposal_personnel: unknown;
  proposal_amount: number | string | null;
  estimated_duration: string | null;
  payment_terms: string | null;
  valid_until: string | null;
  created_at: string | null;
  qualification_sections?: string[] | null;
};

/**
 * Purpose: Defines the pdf image data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type PdfImage = { bytes: Uint8Array; width: number; height: number };
/**
 * Purpose: Defines the packet photo image data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type PacketPhotoImage = PdfImage & { id: string; caption: string | null; timestamp: string | null; hazardId: string | null; hazardName: string | null; photoUrl: string; category: string | null };
/**
 * Purpose: Defines the toc group data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type TocGroup = { title: string; items: string[] };
/**
 * Purpose: Defines the table column data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type TableColumn = { header: string; width: number; align?: 'left' | 'right' | 'center' };
/**
 * Purpose: Defines the table cell data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type TableCell = string | number | null | undefined;
/**
 * Purpose: Defines the table options data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type TableOptions = { totalRowIndex?: number; minRowHeight?: number; avoidSingleRowContinuation?: boolean };
/**
 * Purpose: Represents the complete page state used by the proposal pdf workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type PageState = { commands: string[]; contentId: number; pageId: number };
/**
 * Purpose: Defines the pdf object value data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type PdfObjectValue = string | Uint8Array;

/**
 * Purpose: Encapsulates pdf builder behavior and its internal state for the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
class PdfBuilder {
  private readonly objects: PdfObjectValue[] = [];
  private readonly pages: PageState[] = [];
  private readonly catalogId: number;
  private readonly pagesId: number;
  private readonly fontRegularId: number;
  private readonly fontBoldId: number;
  private readonly fontObliqueId: number;
  private readonly watermarkStateId: number;
  private readonly panelStateId: number;
  private logoImageId: number | null = null;
  private logo: PdfImage | null = null;
  private imageXObjects: Array<{ name: string; id: number }> = [];

  /**
   * Initializes PDF object registries, built-in fonts, graphics states, and an optional JPEG logo.
   * Fallback/error behavior: a null logo produces an unbranded document; invalid image bytes fail when the PDF is rendered or opened.
   */
  constructor(logo: PdfImage | null) {
    this.catalogId = this.addObject('');
    this.pagesId = this.addObject('');
    this.fontRegularId = this.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    this.fontBoldId = this.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    this.fontObliqueId = this.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');
    this.watermarkStateId = this.addObject(`<< /Type /ExtGState /ca ${WATERMARK_OPACITY} /CA ${WATERMARK_OPACITY} >>`);
    this.panelStateId = this.addObject(`<< /Type /ExtGState /ca ${PANEL_OPACITY} /CA ${PANEL_OPACITY} >>`);

    if (logo) {
      this.logo = logo;
      this.logoImageId = this.addStream(
        logo.bytes,
        `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${logo.bytes.length * 2 + 1} >>`,
      );
    }
  }

  /**
   * Renders the add interface and coordinates its user interactions.
   * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
   */
  addPage() {
    const contentId = this.addObject('');
    const pageId = this.addObject('');
    const page = { commands: [], contentId, pageId };
    this.pages.push(page);
    return page;
  }

  /**
   * Computes get logo for the surrounding workflow.
   * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
   */
  getLogo() {
    return this.logo;
  }

  /**
   * Performs draw text for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  drawText(page: PageState, text: string, x: number, y: number, options: { size?: number; color?: string; font?: 'regular' | 'bold' | 'oblique'; align?: 'left' | 'right' | 'center' } = {}) {
    const size = options.size ?? 10;
    const fontName = options.font === 'bold' ? 'F2' : options.font === 'oblique' ? 'F3' : 'F1';
    const color = hexToRgb(options.color ?? NAVY);
    const cleanText = toPdfText(text);
    const textWidth = measureText(cleanText, size);
    const drawX = options.align === 'right' ? x - textWidth : options.align === 'center' ? x - textWidth / 2 : x;
    page.commands.push(`BT /${fontName} ${formatNumber(size)} Tf ${formatNumber(color.r)} ${formatNumber(color.g)} ${formatNumber(color.b)} rg ${formatNumber(drawX)} ${formatNumber(y)} Td <${pdfTextHex(cleanText)}> Tj ET`);
  }

  /**
   * Performs draw wrapped text for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  drawWrappedText(page: PageState, text: string, x: number, y: number, maxWidth: number, options: { size?: number; color?: string; font?: 'regular' | 'bold' | 'oblique'; lineHeight?: number; align?: 'left' | 'right' | 'center' } = {}) {
    const size = options.size ?? 10;
    const lineHeight = options.lineHeight ?? size + 4;
    const lines = wrapText(text, maxWidth, size);
    const textX = options.align === 'center' ? x + maxWidth / 2 : options.align === 'right' ? x + maxWidth : x;
    lines.forEach((line, index) => this.drawText(page, line, textX, y - index * lineHeight, options));
    return y - lines.length * lineHeight;
  }

  /**
   * Performs draw line for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  drawLine(page: PageState, x1: number, y1: number, x2: number, y2: number, color = BLUE, width = 1) {
    const rgb = hexToRgb(color);
    page.commands.push(`${formatNumber(rgb.r)} ${formatNumber(rgb.g)} ${formatNumber(rgb.b)} RG ${formatNumber(width)} w ${formatNumber(x1)} ${formatNumber(y1)} m ${formatNumber(x2)} ${formatNumber(y2)} l S`);
  }

  /**
   * Performs draw rect for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  drawRect(page: PageState, x: number, y: number, width: number, height: number, options: { fill?: string; stroke?: string; strokeWidth?: number; opacity?: number } = {}) {
    const segments: string[] = [];
    if (options.opacity !== undefined && options.opacity < 1) segments.push('q /GS2 gs');
    if (options.fill) {
      const fill = hexToRgb(options.fill);
      segments.push(`${formatNumber(fill.r)} ${formatNumber(fill.g)} ${formatNumber(fill.b)} rg`);
    }
    if (options.stroke) {
      const stroke = hexToRgb(options.stroke);
      segments.push(`${formatNumber(stroke.r)} ${formatNumber(stroke.g)} ${formatNumber(stroke.b)} RG ${formatNumber(options.strokeWidth ?? 0.5)} w`);
    }
    segments.push(`${formatNumber(x)} ${formatNumber(y)} ${formatNumber(width)} ${formatNumber(height)} re`);
    segments.push(options.fill && options.stroke ? 'B' : options.fill ? 'f' : 'S');
    if (options.opacity !== undefined && options.opacity < 1) segments.push('Q');
    page.commands.push(segments.join(' '));
  }

  /**
   * Performs add jpeg image for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  addJpegImage(image: PdfImage) {
    const name = `Img${this.imageXObjects.length + 1}`;
    const id = this.addStream(
      image.bytes,
      `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${image.bytes.length * 2 + 1} >>`,
    );
    this.imageXObjects.push({ name, id });
    return name;
  }

  /**
   * Performs draw named image for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  drawNamedImage(page: PageState, name: string, x: number, y: number, width: number, height: number) {
    page.commands.push('q');
    page.commands.push(`${formatNumber(width)} 0 0 ${formatNumber(height)} ${formatNumber(x)} ${formatNumber(y)} cm /${name} Do`);
    page.commands.push('Q');
  }

  /** Draws the complete organization logo, proportionally scaled and centered inside the supplied bounds. */
  drawContainedLogo(page: PageState, bounds: ImageBounds, opacity = 1) {
    const logo = this.logo;
    if (!this.logoImageId || !logo) return;
    const placement = containImage(logo, bounds);

    page.commands.push('q');
    if (opacity < 1) page.commands.push('/GS1 gs');
    page.commands.push(`${formatNumber(placement.width)} 0 0 ${formatNumber(placement.height)} ${formatNumber(placement.x)} ${formatNumber(placement.y)} cm /Logo Do`);
    page.commands.push('Q');
  }

  /**
   * Performs append pdf pages for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  appendPdfPages(bytes: Uint8Array) {
    const binary = bytesToBinaryString(bytes);
    const objectMatches = [...binary.matchAll(/(\d+)\s+(\d+)\s+obj\s*([\s\S]*?)\s*endobj/g)];
    if (!objectMatches.length) throw new Error('No PDF objects found.');

    const sourceObjectIds = objectMatches.map((match) => Number(match[1]));
    const idMap = new Map<number, number>();
    sourceObjectIds.forEach((sourceId) => idMap.set(sourceId, this.objects.length + idMap.size + 1));

    const pageSourceIds = objectMatches
      .filter((match) => /\/Type\s*\/Page(?!s)/.test(match[3]))
      .map((match) => Number(match[1]));

    if (!pageSourceIds.length) throw new Error('No PDF pages found.');

    for (const match of objectMatches) {
      const sourceId = Number(match[1]);
      let body = match[3].replace(/(\d+)\s+0\s+R/g, (_ref, refId: string) => `${idMap.get(Number(refId)) ?? Number(refId)} 0 R`);
      if (pageSourceIds.includes(sourceId)) {
        body = body.replace(/\/Parent\s+\d+\s+0\s+R/, `/Parent ${this.pagesId} 0 R`);
      }
      this.objects.push(binaryStringToBytes(body));
    }

    for (const sourcePageId of pageSourceIds) {
      const pageId = idMap.get(sourcePageId);
      if (pageId) this.pages.push({ commands: [], contentId: 0, pageId });
    }

    return pageSourceIds.length;
  }

  /**
   * Performs save for the surrounding workflow.
   * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
   */
  save() {
    for (const page of this.pages) {
      if (!page.contentId) continue;
      const stream = page.commands.join('\n');
      this.setObject(page.contentId, `<< /Length ${byteLength(stream)} >>\nstream\n${stream}\nendstream`);
      const xObjectEntries = [this.logoImageId ? `/Logo ${this.logoImageId} 0 R` : '', ...this.imageXObjects.map((image) => `/${image.name} ${image.id} 0 R`)].filter(Boolean).join(' ');
      const xObjects = xObjectEntries ? `/XObject << ${xObjectEntries} >>` : '';
      this.setObject(page.pageId, `<< /Type /Page /Parent ${this.pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${this.fontRegularId} 0 R /F2 ${this.fontBoldId} 0 R /F3 ${this.fontObliqueId} 0 R >> /ExtGState << /GS1 ${this.watermarkStateId} 0 R /GS2 ${this.panelStateId} 0 R >> ${xObjects} >> /Contents ${page.contentId} 0 R >>`);
    }

    this.setObject(this.pagesId, `<< /Type /Pages /Kids [${this.pages.map((page) => `${page.pageId} 0 R`).join(' ')}] /Count ${this.pages.length} >>`);
    this.setObject(this.catalogId, `<< /Type /Catalog /Pages ${this.pagesId} 0 R >>`);

    const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const chunks: BlobPart[] = [header];
    const offsets: number[] = [0];
    let offset = byteLength(header);

    this.objects.forEach((object, index) => {
      offsets.push(offset);
      const prefix = `${index + 1} 0 obj\n`;
      const suffix = '\nendobj\n';
      chunks.push(prefix, blobPartForObject(object), suffix);
      offset += byteLength(prefix) + objectByteLength(object) + byteLength(suffix);
    });

    const xrefOffset = offset;
    const xrefRows = offsets.map((item, index) => (index === 0 ? '0000000000 65535 f ' : `${String(item).padStart(10, '0')} 00000 n `));
    const trailer = `xref\n0 ${this.objects.length + 1}\n${xrefRows.join('\n')}\ntrailer\n<< /Size ${this.objects.length + 1} /Root ${this.catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    chunks.push(trailer);
    return new Blob(chunks, { type: 'application/pdf' });
  }

  /**
   * Performs add object for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private addObject(value: string) {
    this.objects.push(value);
    return this.objects.length;
  }

  /**
   * Performs set object for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private setObject(id: number, value: PdfObjectValue) {
    this.objects[id - 1] = value;
  }

  /**
   * Performs add stream for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private addStream(bytes: Uint8Array, dictionary: string) {
    this.objects.push(`${dictionary}\nstream\n${bytesToHexString(bytes)}>\nendstream`);
    return this.objects.length;
  }
}

/**
 * Purpose: Encapsulates proposal pdf renderer behavior and its internal state for the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
class ProposalPdfRenderer {
  private currentPage: PageState;
  private pageNumber = 0;
  private y = PAGE_HEIGHT - 118;
  private includeProposalEnhancements = true;

  /**
   * Initializes proposal rendering state and allocates the first PDF page.
   * Fallback/error behavior: nullable organization data is handled by downstream display defaults; PDF allocation failures propagate.
   */
  constructor(
    private readonly pdf: PdfBuilder,
    private readonly proposal: ProposalPdfRecord,
    private readonly organization: OrganizationSettings | null,
    private readonly operationalPersonnel: ProposalOperationalPersonnel[] = [],
  ) {
    this.currentPage = this.pdf.addPage();
  }

  /**
   * Performs render for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  render() {
    this.renderCover();
    this.renderProposalContent();
  }

  /**
   * Performs render proposal content for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  renderProposalContent(options: { sectionTitle?: string; includeProposalEnhancements?: boolean } = {}) {
    const includeProposalEnhancements = options.includeProposalEnhancements ?? true;
    this.includeProposalEnhancements = includeProposalEnhancements;
    const personnelLanguage = buildProposalPersonnelLanguage(this.operationalPersonnel);
    const proposalRpicName = clean(this.proposal.proposed_rpic_name) || clean(this.proposal.proposed_rpic);
    const displayedRpic = resolveProposalRpic(this.operationalPersonnel, {
      personnelId: this.proposal.proposed_rpic_id,
      name: proposalRpicName,
    });
    this.startContentPage();
    if (options.sectionTitle) this.majorSection(options.sectionTitle);
    this.section('EXECUTIVE SUMMARY', undefined, 80);
    this.paragraph(buildExecutiveSummary(this.proposal, this.organization, personnelLanguage, displayedRpic.name), 12);
    const companyStatement = clean(this.organization?.companyStatement);
    if (includeProposalEnhancements && companyStatement) {
      this.section(`ABOUT ${companyNameFor(this.organization).toUpperCase()}`, undefined, 40);
      this.paragraph(companyStatement, 12);
    }
    this.section('SCOPE OF WORK', undefined, 69);
    this.keyValueTable([
      ['Services', buildServiceDescription(this.proposal)],
      ['Site Setup', personnelLanguage.siteSetup],
      ['Operations', 'Operations will be conducted in accordance with applicable FAA regulations, the accepted scope of work, and the operator’s documented Safety Management System. Identified hazards and operational controls will be reviewed before work begins.'],
      ...buildEstimatedDurationRows(includeProposalEnhancements ? this.proposal : null),
      ['Site Restoration', 'Upon completion, equipment, staging materials, and temporary site controls will be removed and the work area will be returned to its pre-operation condition.'],
      ['Deliverables', buildDeliverables(this.proposal)],
      ['Exclusions', buildExclusions(this.proposal)],
    ]);

    this.startContentPage();
    this.section('PERSONNEL', personnelLanguage.personnelHelper, 69);
    this.table(
      [
        ['Role', 'Assigned Individual', 'Credentials / Notes'],
        ['Remote Pilot in Command', displayedRpic.name || 'To be assigned', this.operationalPersonnel.find((assignment) => assignment.role === 'RPIC')?.qualificationsSummary || clean(this.proposal.proposed_rpic_credentials) || 'Credentials verified before operation'],
        ...this.operationalPersonnel
          .filter((assignment) => assignment.role !== 'RPIC' && assignment.name)
          .map((assignment) => [clean(assignment.role) || 'Operational Support', clean(assignment.name), clean(assignment.qualificationsSummary) || 'No qualifications recorded']),
      ],
      [130, 170, 187],
    );
    this.section('EQUIPMENT', 'Equipment may be adjusted before deployment to match site conditions and deliverable requirements.', 69);
    this.table(
      [
        ['Equipment', 'Purpose'],
        ...buildEquipmentRows(this.proposal),
      ],
      [250, 237],
    );
    const materialRows = includeProposalEnhancements && this.organization?.includeMaterialsUsedInProposal !== false ? buildMaterialRows(this.proposal) : [];
    if (materialRows.length) {
      this.section('MATERIALS USED', undefined, 69);
      this.table([['Material', 'Purpose'], ...materialRows], [250, 237]);
      this.paragraph('Safety Data Sheets (SDS) and product documentation are available upon request and are automatically included with the completed job record, when applicable.', 8);
    }
    this.section('PRELIMINARY HAZARD ASSESSMENT', 'Final site-specific hazards are verified before flight.', 69);
    this.table(
      [
        ['Hazard', 'Category', 'Mitigation'],
        ...buildHazardRows(this.proposal),
      ],
      [150, 95, 242],
      { avoidSingleRowContinuation: true },
    );

    this.startContentPage();
    this.section('AIRSPACE REVIEW', 'Airspace conditions are rechecked before flight.', 69);
    this.keyValueTable([
      ['Airspace Classification', clean(this.proposal.airspace_class) || PLACEHOLDER],
      ['Relevant Airport / Heliport', clean(this.proposal.relevant_airport_heliport) || PLACEHOLDER],
      ['LAANC Requirement', booleanDisplay(this.proposal.laanc_required)],
      ['Additional Authorization Required', booleanDisplay(this.proposal.additional_authorization_required)],
      ['Known Airspace Restrictions / TFR Considerations', clean(this.proposal.known_airspace_restrictions) || 'None identified at proposal stage'],
      ['Preliminary Operational Finding', buildAirspaceFindings(this.proposal)],
    ]);
    this.section('PRICING', undefined, 69);
    const amount = currency(this.proposal.proposal_amount);
    this.table(
      [
        ['Service Description', 'Qty', 'Unit Price', 'Total'],
        [buildServiceDescription(this.proposal), amount ? '1' : '-', amount || 'TBD', amount || 'TBD'],
        ['TOTAL PROPOSAL PRICE', '', '', amount || 'TBD'],
      ],
      [237, 50, 100, 100],
      { totalRowIndex: 2 },
    );
    if (includeProposalEnhancements && this.organization?.includePaymentTermsInProposal !== false && clean(this.proposal.payment_terms)) {
      this.section('PAYMENT TERMS', undefined, 80);
      this.paragraph(clean(this.proposal.payment_terms), 8);
    }
    const serviceCommitment = proposalServiceCommitment(this.organization);
    if (includeProposalEnhancements && this.organization?.includeServiceCommitmentInProposal !== false && serviceCommitment) {
      this.section('SERVICE COMMITMENT', undefined, 80);
      this.paragraph(serviceCommitment, 8);
    }
    this.section('PROJECT ASSUMPTIONS & SAFETY CONDITIONS', undefined, 21);
    this.bullets([
      'Work is planned around site access, weather, airspace, people, property, and mission constraints.',
      personnelLanguage.conditionsVerification,
      'Operations may be delayed, modified, or stopped when safety or quality conditions require it.',
      'Weather, safe site access, and client coordination are required.',
      'Airspace authorization availability is assumed when applicable.',
      'Scope changes or additional site requirements may require written authorization.',
    ]);
    this.acceptanceBlock();
  }

  /**
   * Performs render closeout cover for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  renderCloseoutCover(rows: Array<[string, string]>) {
    this.pageNumber = 1;
    this.watermark(this.currentPage);
    const companyName = companyNameFor(this.organization);
    const logo = this.pdf.getLogo();
    const centerX = PAGE_WIDTH / 2;
    if (logo) this.pdf.drawContainedLogo(this.currentPage, { x: centerX - 90, y: PAGE_HEIGHT - 173, width: 180, height: 82 });
    else this.pdf.drawWrappedText(this.currentPage, companyName, MARGIN, PAGE_HEIGHT - 118, PAGE_WIDTH - MARGIN * 2, { size: 22, font: 'bold', color: NAVY, align: 'center', lineHeight: 26 });
    this.pdf.drawWrappedText(this.currentPage, 'Completed Job Record', MARGIN + 28, PAGE_HEIGHT - 226, PAGE_WIDTH - (MARGIN + 28) * 2, { size: 13, font: 'bold', color: BLUE, align: 'center', lineHeight: 16 });
    this.pdf.drawLine(this.currentPage, MARGIN + 82, PAGE_HEIGHT - 254, PAGE_WIDTH - MARGIN - 82, PAGE_HEIGHT - 254, BLUE, 1.1);
    const blockX = MARGIN + 18;
    const blockWidth = PAGE_WIDTH - (MARGIN + 18) * 2;
    const rowHeight = 30;
    const blockHeight = rows.length * rowHeight + 40;
    const startY = PAGE_HEIGHT - 308;
    this.pdf.drawRect(this.currentPage, blockX, startY - blockHeight, blockWidth, blockHeight, { fill: SOFT_PANEL, stroke: LIGHT_GRAY, strokeWidth: 0.45, opacity: 0.5 });
    this.pdf.drawText(this.currentPage, 'COMPLETED PROJECT RECORD', blockX + 24, startY - 24, { size: 8.8, font: 'bold', color: BLUE });
    let rowY = startY - 52;
    rows.forEach(([label, value]) => {
      this.pdf.drawText(this.currentPage, label.toUpperCase(), blockX + 24, rowY, { size: 7.6, font: 'bold', color: GRAY });
      this.pdf.drawWrappedText(this.currentPage, value, blockX + 168, rowY, blockWidth - 196, { size: 9.2, color: NAVY, lineHeight: 11 });
      rowY -= rowHeight;
    });
    // The legal notice sits below the record block and above the footer on every job packet cover.
    const noticeY = Math.min(startY - blockHeight - 28, 150);
    this.pdf.drawText(this.currentPage, PACKET_DISCLAIMER_HEADING.toUpperCase(), blockX, noticeY, { size: 7.6, font: 'bold', color: GRAY });
    this.pdf.drawWrappedText(this.currentPage, PACKET_DISCLAIMER, blockX, noticeY - 13, blockWidth, { size: 7.4, color: GRAY, lineHeight: 9.6 });
    this.footer(this.currentPage, this.pageNumber);
  }

  /**
   * Performs render table of contents for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  renderTableOfContents(groups: TocGroup[]) {
    this.startContentPage(false);
    this.pdf.drawText(this.currentPage, 'TABLE OF CONTENTS', MARGIN, this.y, { size: 15, font: 'bold', color: NAVY });
    this.pdf.drawLine(this.currentPage, MARGIN, this.y - 8, PAGE_WIDTH - MARGIN, this.y - 8, BLUE, 1.05);
    this.y -= 34;
    groups.filter((group) => group.items.length > 0).forEach((group) => {
      this.ensureSpace(32 + group.items.length * 15);
      this.pdf.drawText(this.currentPage, group.title, MARGIN, this.y, { size: 10.5, font: 'bold', color: BLUE });
      this.y -= 18;
      group.items.forEach((item) => {
        this.pdf.drawText(this.currentPage, '•', MARGIN + 8, this.y, { size: 9.5, color: BLUE, font: 'bold' });
        this.pdf.drawText(this.currentPage, item, MARGIN + 24, this.y, { size: 9.4, color: NAVY });
        this.y -= 15;
      });
      this.y -= 10;
    });
  }

  /**
   * Performs render cover for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private renderCover() {
    this.pageNumber = 1;
    this.watermark(this.currentPage);
    const companyName = companyNameFor(this.organization);
    const logo = this.pdf.getLogo();
    const centerX = PAGE_WIDTH / 2;
    const coverTextWidth = PAGE_WIDTH - (MARGIN + 36) * 2;
    const coverTextX = centerX - coverTextWidth / 2;

    if (logo) {
      this.pdf.drawContainedLogo(this.currentPage, { x: centerX - 120, y: PAGE_HEIGHT - 210, width: 240, height: 108 });
    } else {
      this.pdf.drawWrappedText(this.currentPage, companyName, coverTextX, PAGE_HEIGHT - 148, coverTextWidth, { size: 24, font: 'bold', color: NAVY, align: 'center', lineHeight: 28 });
    }

    this.pdf.drawWrappedText(this.currentPage, proposalSubtitle(this.proposal), coverTextX, PAGE_HEIGHT - 270, coverTextWidth, { size: 18, font: 'bold', color: NAVY, align: 'center', lineHeight: 22 });
    this.pdf.drawLine(this.currentPage, MARGIN + 96, PAGE_HEIGHT - 332, PAGE_WIDTH - MARGIN - 96, PAGE_HEIGHT - 332, BLUE, 1.1);

    this.coverInfoBlock(PAGE_HEIGHT - 412);
    this.footer(this.currentPage, this.pageNumber);
  }

  /**
   * Renders the start content interface and coordinates its user interactions.
   * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
   */
  startContentPage(showPageNumber = true) {
    this.pageNumber += 1;
    this.currentPage = this.pdf.addPage();
    this.watermark(this.currentPage);
    this.header(this.currentPage);
    this.footer(this.currentPage, showPageNumber ? this.pageNumber : 1);
    this.y = CONTENT_START_Y;
  }

  /**
   * Implements header for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private header(page: PageState) {
    const companyName = companyNameFor(this.organization);
    const credentials = this.includeProposalEnhancements && this.organization?.includeCompanyCredentialsInProposal !== false ? buildCompanyCredentials(this.organization) : '';
    this.pdf.drawText(page, companyName, MARGIN, PAGE_HEIGHT - 30, { size: 10.5, font: 'bold', color: NAVY });
    const addressY = credentials ? PAGE_HEIGHT - 48 : PAGE_HEIGHT - 41;
    if (credentials) this.pdf.drawText(page, credentials, MARGIN, PAGE_HEIGHT - 39, { size: 6.4, color: GRAY });
    this.pdf.drawWrappedText(page, organizationAddress(this.organization), MARGIN, addressY, 330, { size: 6, color: GRAY, lineHeight: 7.4 });
    this.pdf.drawText(page, organizationContact(this.organization), MARGIN, credentials ? PAGE_HEIGHT - 57 : PAGE_HEIGHT - 51, { size: 6, color: GRAY });
    const logo = this.pdf.getLogo();
    if (logo) this.pdf.drawContainedLogo(page, { x: PAGE_WIDTH - MARGIN - 84, y: PAGE_HEIGHT - 60, width: 84, height: 46 });
  }

  /**
   * Implements footer for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private footer(page: PageState, pageNumber: number) {
    const y = 24;
    this.pdf.drawText(page, 'Prepared Using DroneSMS', MARGIN, y, { size: 7, color: GRAY });
    this.pdf.drawText(page, `Proposal ${proposalNumber(this.proposal)} | Confidential`, PAGE_WIDTH / 2, y, { size: 7, color: GRAY, align: 'center' });
    if (pageNumber > 1) this.pdf.drawText(page, `Page ${pageNumber}`, PAGE_WIDTH - MARGIN, y, { size: 7, color: GRAY, align: 'right' });
  }

  /**
   * Implements watermark for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private watermark(page: PageState) {
    const logo = this.pdf.getLogo();
    if (logo) {
      this.pdf.drawContainedLogo(page, { x: (PAGE_WIDTH - 389) / 2, y: (PAGE_HEIGHT - 389) / 2, width: 389, height: 389 }, WATERMARK_OPACITY);
      return;
    }
    this.pdf.drawText(page, companyNameFor(this.organization), PAGE_WIDTH / 2, PAGE_HEIGHT / 2, { size: 36, font: 'bold', color: LIGHT_GRAY, align: 'center' });
  }

  /**
   * Implements section for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  section(title: string, subtitle?: string, firstContentHeight = 0) {
    const subtitleHeight = subtitle ? SECTION_SUBTITLE_GAP + 11 + SECTION_SUBTITLE_BOTTOM_GAP : 0;
    this.ensureSpace(this.sectionHeaderHeight() + subtitleHeight + firstContentHeight);
    this.drawSectionHeader(title);
    if (subtitle) {
      this.y -= SECTION_SUBTITLE_GAP;
      this.y = this.pdf.drawWrappedText(this.currentPage, subtitle, MARGIN, this.y, PAGE_WIDTH - MARGIN * 2, { size: 8.6, font: 'oblique', color: GRAY, lineHeight: 11 }) - SECTION_SUBTITLE_BOTTOM_GAP;
    }
  }

  /**
   * Implements major section for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  majorSection(title: string) {
    this.ensureSpace(this.sectionHeaderHeight());
    this.y -= SECTION_HEADER_TOP_PADDING;
    this.pdf.drawText(this.currentPage, title, PAGE_WIDTH / 2, this.y - SECTION_HEADER_TITLE_BASELINE_OFFSET, {
      size: SECTION_HEADER_TITLE_SIZE,
      font: 'bold',
      color: NAVY,
      align: 'center',
    });
    this.y -= SECTION_HEADER_LINE_GAP + SECTION_HEADER_BOTTOM_GAP;
  }

  /**
   * Performs draw section header for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private drawSectionHeader(title: string) {
    this.y -= SECTION_HEADER_TOP_PADDING;
    const topLineY = this.y;
    const bottomLineY = topLineY - SECTION_HEADER_LINE_GAP;
    const titleY = topLineY - SECTION_HEADER_TITLE_BASELINE_OFFSET;
    this.pdf.drawLine(this.currentPage, MARGIN, topLineY, PAGE_WIDTH - MARGIN, topLineY, BLUE, 1.05);
    this.pdf.drawText(this.currentPage, title, MARGIN, titleY, { size: SECTION_HEADER_TITLE_SIZE, font: 'bold', color: NAVY });
    this.pdf.drawLine(this.currentPage, MARGIN, bottomLineY, PAGE_WIDTH - MARGIN, bottomLineY, BLUE, 1.05);
    this.y = bottomLineY - SECTION_HEADER_BOTTOM_GAP;
  }

  /**
   * Implements section header height for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private sectionHeaderHeight() {
    return SECTION_HEADER_TOP_PADDING + SECTION_HEADER_LINE_GAP + SECTION_HEADER_BOTTOM_GAP;
  }

  /**
   * Implements legacy section for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private legacySection(title: string, subtitle?: string) {
    this.ensureSpace(subtitle ? 48 : 34);
    this.pdf.drawText(this.currentPage, title, MARGIN, this.y, { size: 12.5, font: 'bold', color: NAVY });
    this.pdf.drawLine(this.currentPage, MARGIN, this.y - 7, PAGE_WIDTH - MARGIN, this.y - 7, BLUE, 1.05);
    this.y -= 20;
    if (subtitle) this.y = this.pdf.drawWrappedText(this.currentPage, subtitle, MARGIN, this.y, PAGE_WIDTH - MARGIN * 2, { size: 8.6, font: 'oblique', color: GRAY, lineHeight: 11 }) - 3;
  }

  /**
   * Implements paragraph for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  paragraph(text: string, spacing = 16) {
    const paragraphs = text.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
    if (paragraphs.length === 0) return;

    const lineHeight = 12.8;
    paragraphs.forEach((paragraph, index) => {
      this.ensureSpace(80);
      const paragraphGap = index < paragraphs.length - 1 ? 7 : spacing;
      // Draw line by line so long operator-entered text continues on the next page instead of running past the footer.
      for (const line of wrapText(paragraph, PAGE_WIDTH - MARGIN * 2, 9.6)) {
        this.ensureSpace(lineHeight);
        this.pdf.drawText(this.currentPage, line, MARGIN, this.y, { size: 9.6, color: NAVY });
        this.y -= lineHeight;
      }
      this.y -= paragraphGap;
    });
  }

  /**
   * Implements bullets for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  bullets(items: string[]) {
    for (const item of items) {
      this.ensureSpace(21);
      this.pdf.drawText(this.currentPage, '•', MARGIN + 5, this.y, { size: 9.5, color: BLUE, font: 'bold' });
      this.y = this.pdf.drawWrappedText(this.currentPage, item, MARGIN + 18, this.y, PAGE_WIDTH - MARGIN * 2 - 18, { size: 9.4, color: NAVY, lineHeight: 12.4 }) - 3;
    }
    this.y -= 6;
  }

  /**
   * Implements key value table for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  keyValueTable(rows: Array<[string, string]>) {
    this.table([['Item', 'Details'], ...rows], [155, 332]);
  }

  /**
   * Implements table for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  table(rows: TableCell[][], columnWidths: number[], options: TableOptions = {}) {
    const columns = rows[0].map((header, index) => ({ header: String(header ?? ''), width: columnWidths[index] ?? 100 }));
    this.drawTable(columns, rows.slice(1), options);
  }

  /**
   * Renders the image document interface and coordinates its user interactions.
   * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
   */
  imageDocumentPage(title: string, rows: Array<[string, string]>, image: PdfImage) {
    this.startContentPage();
    this.legacySection(title);
    this.keyValueTable(rows);
    const maxWidth = PAGE_WIDTH - MARGIN * 2;
    const maxHeight = Math.max(120, this.y - 44);
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    const x = MARGIN + (maxWidth - width) / 2;
    const y = Math.max(44, this.y - height);
    const imageName = this.pdf.addJpegImage(image);
    this.pdf.drawNamedImage(this.currentPage, imageName, x, y, width, height);
    this.y = y - 14;
  }

  /**
   * Performs draw table for the surrounding workflow.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private drawTable(columns: TableColumn[], rows: TableCell[][], options: TableOptions) {
    const x = MARGIN;
    const tableWidth = columns.reduce((sum, column) => sum + column.width, 0);
    const headerHeight = 20;
    const rowLineSets = rows.map((row) => row.map((cell, cellIndex) => wrapText(normalizeTableCellText(cell), columns[cellIndex].width - 12, 8)));
    const rowHeights = rowLineSets.map((cellLines) => Math.max(options.minRowHeight ?? 21, ...cellLines.map((lines) => lines.length * 10 + 10)));

    /**
     * Performs draw header for the surrounding workflow.
     * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
     */
    const drawHeader = () => {
      this.ensureSpace(headerHeight + Math.min(rowHeights[0] ?? 21, 42) + 10);
      this.pdf.drawRect(this.currentPage, x, this.y - headerHeight + 6, tableWidth, headerHeight, { fill: NAVY });
      let headerX = x;
      columns.forEach((column) => {
        this.pdf.drawText(this.currentPage, column.header, headerX + 6, this.y - 8, { size: 8, font: 'bold', color: WHITE });
        headerX += column.width;
      });
      this.pdf.drawLine(this.currentPage, x, this.y - headerHeight + 6, x + tableWidth, this.y - headerHeight + 6, BLUE, 0.9);
      this.y -= headerHeight;
    };

    drawHeader();

    rows.forEach((_row, rowIndex) => {
      const rowHeight = rowHeights[rowIndex];
      const followingRowHeight = rowHeights[rowIndex + 1] ?? 0;
      const remainingRows = rows.length - rowIndex;
      const wouldLeaveSingleFinalRow = options.avoidSingleRowContinuation && remainingRows === 2 && this.y - (rowHeight + followingRowHeight + 10) <= 52 && this.y - (rowHeight + 10) > 52;

      if (wouldLeaveSingleFinalRow) {
        this.startContentPage();
        drawHeader();
      } else if (this.y - (rowHeight + 10) <= 52) {
        this.startContentPage();
        drawHeader();
      }

      const rowY = this.y - rowHeight + 6;
      const isTotal = options.totalRowIndex === rowIndex + 1;
      const fill = isTotal ? LIGHT_BLUE : rowIndex % 2 === 1 ? ZEBRA : undefined;
      const opacity = isTotal ? TOTAL_ROW_OPACITY : fill ? TABLE_ROW_OPACITY : undefined;
      this.pdf.drawRect(this.currentPage, x, rowY, tableWidth, rowHeight, { fill, stroke: LIGHT_GRAY, strokeWidth: 0.35, opacity });
      let currentX = x;
      columns.forEach((column, cellIndex) => {
        if (cellIndex > 0) this.pdf.drawLine(this.currentPage, currentX, rowY, currentX, rowY + rowHeight, LIGHT_GRAY, 0.35);
        const lines = rowLineSets[rowIndex][cellIndex];
        lines.forEach((line, lineIndex) => {
          const textX = column.align === 'right' ? currentX + column.width - 6 : currentX + 6;
          this.pdf.drawText(this.currentPage, line, textX, this.y - 8 - lineIndex * 10, { size: 8, font: isTotal ? 'bold' : 'regular', color: NAVY, align: column.align });
        });
        currentX += column.width;
      });
      this.y -= rowHeight;
    });
    this.y -= 12;
  }

  /**
   * Implements cover info block for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private coverInfoBlock(startY: number) {
    const rows: Array<[string, string]> = [
      ['Proposal Number', proposalNumber(this.proposal)],
      ['Date', formatDate(this.proposal.created_at) || 'Date to be confirmed'],
      ['Valid Through', formatDate(this.proposal.valid_until) || 'Validity date to be confirmed'],
      ['Client', clientDisplay(this.proposal)],
      ['Property', clean(this.proposal.site_address) || 'Property or operating area to be confirmed'],
      ['Prepared By', preparedByDisplay(this.proposal, this.organization)],
    ];
    const blockX = MARGIN + 18;
    const blockWidth = PAGE_WIDTH - (MARGIN + 18) * 2;
    const rowHeight = 42;
    const blockHeight = rows.length * rowHeight + 42;
    this.pdf.drawRect(this.currentPage, blockX, startY - blockHeight, blockWidth, blockHeight, { fill: SOFT_PANEL, stroke: LIGHT_GRAY, strokeWidth: 0.45, opacity: 0.5 });
    this.pdf.drawText(this.currentPage, 'PROPOSAL INFORMATION', blockX + 28, startY - 29, { size: 8.8, font: 'bold', color: BLUE });

    let y = startY - 60;
    rows.forEach((row) => {
      this.pdf.drawText(this.currentPage, row[0].toUpperCase(), blockX + 28, y, { size: 7.8, font: 'bold', color: GRAY });
      this.pdf.drawWrappedText(this.currentPage, row[1], blockX + 164, y, blockWidth - 198, { size: 9.5, color: NAVY, lineHeight: 11.8 });
      y -= rowHeight;
    });
  }


  /**
   * Implements acceptance block for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private acceptanceBlock() {
    const acceptanceText = 'Signature constitutes acceptance of the scope, pricing, and conditions in this proposal.';
    const headingHeight = 34;
    const paragraphHeight = wrapText(acceptanceText, PAGE_WIDTH - MARGIN * 2, 9.6).length * 12.8 + 8;
    const signatureHeight = 128;
    this.ensureSpace(headingHeight + paragraphHeight + signatureHeight);
    this.section('ACCEPTANCE');
    this.paragraph(acceptanceText, 8);
    this.signatureBlock();
  }

  /**
   * Implements signature block for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  private signatureBlock() {
    const panelHeight = 116;
    this.ensureSpace(panelHeight + 12);
    const panelY = this.y - panelHeight;
    const panelWidth = PAGE_WIDTH - MARGIN * 2;
    this.pdf.drawRect(this.currentPage, MARGIN, panelY, panelWidth, panelHeight, { fill: SOFT_PANEL, stroke: LIGHT_GRAY, strokeWidth: 0.6, opacity: PANEL_OPACITY });
    this.pdf.drawText(this.currentPage, 'Client Authorization', MARGIN + 18, this.y - 17, { size: 11.5, font: 'bold', color: NAVY });

    const leftX = MARGIN + 18;
    const rightX = PAGE_WIDTH / 2 + 14;
    const lineWidth = 190;
    const firstRowY = this.y - 49;
    const secondRowY = this.y - 88;
    this.signatureField('Authorized Name', leftX, firstRowY, lineWidth);
    this.signatureField('Title', rightX, firstRowY, lineWidth);
    this.signatureField('Signature', leftX, secondRowY, lineWidth);
    this.signatureField('Date', rightX, secondRowY, lineWidth);
    this.y = panelY - 10;
  }

  /**
   * Renders the signature field interface and coordinates its user interactions.
   * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
   */
  private signatureField(label: string, x: number, y: number, width: number) {
    this.pdf.drawLine(this.currentPage, x, y, x + width, y, LIGHT_GRAY, 1);
    this.pdf.drawText(this.currentPage, label, x, y - 11, { size: 7.6, font: 'regular', color: GRAY });
  }

  /**
   * Implements ensure space for this module.
   * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
   */
  ensureSpace(required: number) {
    if (this.y - required > 52) return;
    this.startContentPage();
  }
}

/**
 * Performs generate proposal pdf for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
export async function generateProposalPdf(proposalId: string) {
  const proposal = await loadProposalForPdf(proposalId);
  const organization = proposal.organization_id ? await loadOrganizationSettingsById(proposal.organization_id) : null;
  const logo = await loadLogoImage(organization);
  const pdf = new PdfBuilder(logo);
  const renderer = new ProposalPdfRenderer(pdf, proposal, organization, await loadProposalOperationalPersonnel(proposal));
  renderer.render();
  const sections = normalizeQualificationSections(proposal.qualification_sections);
  if (sections.length) await renderQualificationAppendix(renderer, pdf, proposal, sections);
  const blob = pdf.save();
  const fileName = buildProposalPdfFileName(proposal, proposal.user_id);
  const displayFileName = buildProposalPdfDisplayFileName(proposal);
  downloadBlob(blob, displayFileName);

  try {
    await retainProposalPdf(blob, fileName, displayFileName, proposal);
    return { saved: true };
  } catch (error) {
    console.error('Unable to save proposal PDF to DroneSMS records.', error);
    return { saved: false, error };
  }
}



/**
 * Purpose: Represents job packet record data read, written, or rendered by the proposal pdf workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type JobPacketRecord = {
  id: string; organization_id: string; user_id: string | null; name: string; service_type: string | null; location: string | null; planned_date: string | null; status: string | null; source_proposal_id: string | null; source_proposal_number: string | null; client_name?: string | null; site_address?: string | null;
};

/**
 * Purpose: Defines the job packet personnel assignment data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type JobPacketPersonnelAssignment = { assigned_role: string | null; personnel: { id: string; full_name: string | null; role: string | null; part_107_certificate_number: string | null; part_107_expiration_date: string | null; training_expiration_date: string | null; status: string | null } | null };
/**
 * Purpose: Represents job packet equipment reference document data read, written, or rendered by the proposal pdf workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type JobPacketEquipmentReferenceDocument = { document_type: string; file_name: string | null; display_file_name: string | null; storage_path: string | null; mime_type: string | null; created_at: string | null };
/**
 * Purpose: Defines the job packet equipment assignment data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type JobPacketEquipmentAssignment = { equipment: { name: string | null; equipment_type: string | null; status: string | null; make?: string | null; product_category?: string | null; typical_mix_ratio?: string | null; application_notes?: string | null; equipment_reference_documents?: JobPacketEquipmentReferenceDocument[] } | null };
/**
 * Purpose: Defines the job packet safety event data contract used by the proposal pdf module.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type JobPacketSafetyEvent = { category: string | null; description: string | null; immediate_actions_taken: string | null; outcome: string | null; created_at: string | null; occurred_at: string | null; faa_report_deadline: string | null; faa_reported_at: string | null; faa_report_reference: string | null; post_incident_checklist?: unknown; post_incident_notes?: string | null };
type JobPacketJha = { status: string | null; safety_manager_name: string | null; safety_manager_role_label: string | null; safety_manager_reviewed_at: string | null; safety_manager_review_stale: boolean | null; rpic_name: string | null; rpic_role_label: string | null; rpic_accepted_at: string | null; rpic_acceptance_stale: boolean | null; faa_airspace_class: string | null; laanc_required: string | null; relevant_airport_heliport: string | null; nearby_airport_heliport?: string | null; known_airspace_restrictions: string | null; additional_authorization_required: string | null; nearest_hospital: string | null; emergency_facility_address: string | null; crew_briefed: boolean | null; controls_in_place: boolean | null; certified_at: string | null; hazard_entries: unknown; ppe_requirements: unknown; runoff_risk: boolean | null; containment_plan: string | null; water_body_proximity: boolean | null; secondary_containment_in_place: boolean | null; reclamation_method: string | null; reclamation_volume_estimate: number | string | null; disposal_vendor_name_contact: string | null; water_body_distance: number | string | null; water_body_type: string | null; wind_speed?: number | string | null; weather?: string | null; visibility?: string | null; weather_conditions?: string | null; site_brief_snapshot_id?: string | null };
type JobPacketPreflight = Record<string, unknown> & { status: string | null; notes?: string | null; checklist_states?: unknown; final_rpic_approval?: boolean | null };
type JobPacketReadiness = OperationReadinessRecord & { rpic_name: string | null; approved_by_name: string | null; approved_by_user_id: string | null };
type JobPacketCloseout = { operation_result: string | null; deviation_narrative: string | null; updated_at: string | null };
type JobPacketOverride = { item_type: string; item_name: string | null; item_date: string | null; reason: string | null; approved_by_name: string | null; approved_at: string };
/**
 * Purpose: Represents job packet photo data read, written, or rendered by the proposal pdf workflow.
 * Fallback/error behavior: This declaration is compile-time only; nullable and optional fields are handled by the owning loader, normalizer, or UI fallback.
 * Known limitation: TypeScript does not generate runtime validation from this declaration, so untrusted service data still requires explicit normalization.
 */
type JobPacketPhoto = { id: string; hazard_id: string | null; hazard_name: string | null; photo_url: string; caption: string | null; include_in_packet: boolean; created_at: string | null; category?: string | null };

/**
 * Performs generate job packet pdf for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
export async function generateJobPacketPdf(jobId: string) {
  const packet = await loadJobPacketForPdf(jobId);
  const organization = await loadOrganizationSettingsById(packet.job.organization_id);
  const logo = await loadLogoImage(organization);
  const pdf = new PdfBuilder(logo);
  const proposal = packet.proposal ?? buildPacketPlaceholderProposal(packet.job);
  const renderer = new ProposalPdfRenderer(pdf, proposal, organization, packet.assignments.map((assignment) => ({ personnelId: assignment.personnel?.id, name: assignment.personnel?.full_name, role: assignment.assigned_role })));
  const packetPhotos = await loadPacketPhotoImages(packet.photos);
  const toc = buildCloseoutTableOfContents(packet, packetPhotos);

  renderer.renderCloseoutCover(buildCloseoutCoverRows(packet, proposal, organization));
  renderer.renderTableOfContents(toc);
  renderer.renderProposalContent({ sectionTitle: 'PROPOSAL', includeProposalEnhancements: false });

  renderer.startContentPage();
  renderer.majorSection('COMPLETED JOB RECORD');

  renderer.section('JOB INFORMATION');
  renderer.keyValueTable([
    ['Job Name', clean(packet.job.name)],
    ['Client', clean(packet.job.client_name) || clean(packet.proposal?.client_name) || PLACEHOLDER],
    ['Service Type', clean(packet.job.service_type) || PLACEHOLDER],
    ['Site Address', clean(packet.job.site_address) || clean(packet.job.location) || clean(packet.proposal?.site_address) || PLACEHOLDER],
    ['Planned Date', formatDate(packet.job.planned_date) || 'Not scheduled'],
    ['Actual / Completion Date', formatDate(packet.closeout?.updated_at) || 'Not recorded'],
    ['Job Status', clean(packet.job.status) || PLACEHOLDER],
    ['Result', clean(packet.closeout?.operation_result) || 'Not recorded'],
  ]);
  renderer.section('CREW ASSIGNMENT');
  renderer.table([['Role', 'Crew Member'], ...(packet.assignments.length ? packet.assignments.map((a) => [clean(a.assigned_role) || clean(a.personnel?.role) || 'Crew', clean(a.personnel?.full_name) || 'Personnel record unavailable']) : [['Not assigned', 'No crew assigned.']])], [170, 317]);
  renderer.section('CREW TRAINING & QUALIFICATIONS', `Training currency and aircraft-class qualifications as of ${formatDate(new Date().toISOString())}.`);
  renderer.table([['Crew Member', 'Training Currency', 'Qualifications'], ...(packet.crewTraining.rows.length ? packet.crewTraining.rows : [['No crew assigned.', '', '']])], [150, 187, 150]);
  renderer.section('FLIGHT LOG');
  renderer.table([['Flight', 'Pilot / Aircraft', 'Takeoff', 'Duration', 'Anomaly'], ...(packet.crewTraining.flights.length ? packet.crewTraining.flights.map((flight) => [
    String(flight.flight_number),
    `${clean(flight.pilot?.full_name) || 'Unknown pilot'} / ${clean(flight.aircraft?.name) || 'Unknown aircraft'}`,
    formatAttestationDateTime(flight.takeoff_at),
    formatDuration(flight.duration_minutes),
    flight.had_anomaly ? clean(flight.anomaly_description) || 'Yes' : 'None',
  ]) : [['—', 'No flights logged for this job.', '', '', '']])], [42, 150, 110, 60, 125]);
  if (packet.crewTraining.flights.length) renderer.keyValueTable([['Total flight time', formatDuration(packet.crewTraining.flights.reduce((sum, flight) => sum + (Number(flight.duration_minutes) || 0), 0))]]);
  renderer.section('AUTHORIZATIONS');
  renderer.table([['Authorization', 'Type / Title', 'In Effect', 'Conditions'], ...(packet.compliance.authorizations.length ? packet.compliance.authorizations.map((item) => [
    clean(item.reference_number),
    `${clean(item.authorization_type)}: ${clean(item.title)}`,
    `${formatDate(item.effective_on)} to ${item.expires_on ? formatDate(item.expires_on) : 'no expiry'}${authorizationState(item, packet.compliance.jobDate) === 'Active' || authorizationState(item, packet.compliance.jobDate) === 'Expiring' ? '' : ` (${authorizationState(item, packet.compliance.jobDate).toLowerCase()} on the job date)`}`,
    clean(item.conditions) || 'None recorded',
  ]) : [['None linked', 'No waiver, airspace authorization, or permit was linked to this job.', '', '']])], [90, 140, 110, 147]);
  renderer.section('INSURANCE');
  renderer.keyValueTable([
    ...(packet.compliance.insurance.active.length
      ? packet.compliance.insurance.active.map((policy) => [policy.coverage_type, `${clean(policy.carrier)} ${clean(policy.policy_number)} · ${formatMoney(policy.per_occurrence_limit)} per occurrence / ${formatMoney(policy.aggregate_limit)} aggregate · ${formatDate(policy.effective_on)} to ${formatDate(policy.expires_on)}`] as [string, string])
      : [['Coverage on job date', 'No insurance policy recorded for the job date.'] as [string, string]]),
    ['Additional insured', packet.compliance.insurance.endorsements.length
      ? `${clean(packet.job.client_name)} named${packet.compliance.insurance.endorsements[0].endorsement_reference ? ` (${clean(packet.compliance.insurance.endorsements[0].endorsement_reference)})` : ''}`
      : clean(packet.job.client_name) ? `${clean(packet.job.client_name)} not named` : 'No client recorded'],
  ]);
  renderer.section('EQUIPMENT ASSIGNMENT');
  renderer.table([['Equipment', 'Type / Purpose'], ...(packet.equipmentAssignments.length ? packet.equipmentAssignments.map((a) => [clean(a.equipment?.name) || 'Equipment record unavailable', clean(a.equipment?.equipment_type) || 'Unknown type']) : [['Not assigned', 'Equipment was not assigned in the job record.']])], [220, 267]);
  renderer.section('JHA SUMMARY');
  renderJhaSummary(renderer, pdf, packet.jha, packetPhotos);
  renderer.section('EMERGENCY PLANNING / CREW BRIEFING');
  renderer.keyValueTable([
    ['Nearest Hospital / Emergency Facility', clean(packet.jha?.nearest_hospital) || 'Not recorded'],
    ...(clean(packet.jha?.emergency_facility_address) ? [['Emergency Facility Address', clean(packet.jha?.emergency_facility_address)] as [string, string]] : []),
  ]);
  renderer.section('OPERATIONAL CONFIRMATIONS');
  renderer.keyValueTable([['Crew briefing completed', packet.jha?.crew_briefed ? 'Confirmed' : 'Not confirmed'], ['Required controls in place', packet.jha?.controls_in_place ? 'Confirmed' : 'Not confirmed']]);
  renderer.section('SAFETY MANAGER REVIEW');
  renderer.keyValueTable([['Safety Manager', packet.jha?.safety_manager_name ? `${clean(packet.jha.safety_manager_name)} — ${clean(packet.jha.safety_manager_role_label) || 'Safety Manager'}` : 'No Safety Manager Review recorded'], ['Review Status', packet.jha?.safety_manager_review_stale ? 'Re-review required' : packet.jha?.safety_manager_reviewed_at ? 'Reviewed' : 'Pending'], ['Reviewed', packet.jha?.safety_manager_reviewed_at ? formatAttestationDateTime(packet.jha.safety_manager_reviewed_at) : 'Not recorded']]);
  renderer.section('RPIC ACCEPTANCE');
  renderer.keyValueTable([['RPIC', packet.jha?.rpic_name ? `${clean(packet.jha.rpic_name)} — ${clean(packet.jha.rpic_role_label) || 'RPIC'}` : 'No RPIC Acceptance recorded'], ['Acceptance Status', packet.jha?.rpic_acceptance_stale ? 'Re-acceptance required' : packet.jha?.rpic_accepted_at ? 'Accepted' : 'Pending'], ['Accepted', packet.jha?.rpic_accepted_at ? formatAttestationDateTime(packet.jha.rpic_accepted_at) : 'Not recorded']]);
  renderer.startContentPage();
  renderer.majorSection('CLOSEOUT & SUPPORTING DOCUMENTATION');
  const environmentalRows = buildEnvironmentalRows(packet.jha);
  if (environmentalRows.length) { renderer.section('ENVIRONMENTAL CONTROLS'); renderer.keyValueTable(environmentalRows); }
  // One section each for site conditions and airspace: the JHA's accepted values, then what the accepted site brief adds.
  const siteConditionRows = buildSiteConditionRows(packet.jha, packet.acceptedBrief);
  if (siteConditionRows.length) { renderer.section('SITE CONDITIONS', packet.acceptedBrief?.source, 60); renderer.keyValueTable(siteConditionRows); }
  renderer.section('AIRSPACE REVIEW', packet.acceptedBrief?.source, 60);
  renderer.keyValueTable([['Airspace Class', clean(packet.jha?.faa_airspace_class) || PLACEHOLDER], ['Relevant Airport / Heliport', clean(packet.jha?.relevant_airport_heliport) || clean(packet.jha?.nearby_airport_heliport) || 'Not recorded'], ['LAANC Required', clean(packet.jha?.laanc_required) || PLACEHOLDER], ['Additional Authorization Required', clean(packet.jha?.additional_authorization_required) || PLACEHOLDER], ['Known Airspace Restrictions / TFR Considerations', clean(packet.jha?.known_airspace_restrictions) || 'None recorded'], ['Operational Finding', packet.jha ? `JHA status: ${clean(packet.jha.status) || 'Draft'}. Controls in place: ${packet.jha.controls_in_place ? 'Yes' : 'No'}.` : 'Airspace review not started.'], ...(packet.acceptedBrief?.airspace ?? [])]);
  renderer.section('PREFLIGHT CHECKLIST');
  renderer.table([['Checklist Item', 'State'], ...buildPreflightRows(packet.preflight)], [300, 187]);
  renderer.section('READY TO OPERATE');
  renderer.keyValueTable(buildReadinessPacketRows(packet.readiness, formatAttestationDateTime));
  if (packet.overrides.length) {
    renderer.section('SAFETY MANAGER OVERRIDES', 'Items accepted in writing by the Safety Manager before Ready to Operate.');
    renderer.table([['Item', 'Accepted By', 'Reason'], ...packet.overrides.map((o) => [`${clean(o.item_name)}: ${o.item_type === 'maintenance_overdue' ? `maintenance due ${formatDate(o.item_date)}` : `training expired ${formatDate(o.item_date)}`}`, `${clean(o.approved_by_name)}, ${formatAttestationDateTime(o.approved_at)}`, clean(o.reason)])], [150, 120, 217]);
  }
  renderer.section('SAFETY EVENTS');
  renderer.table([['Category', 'Outcome', 'Details', 'FAA reportability'], ...(packet.safetyEvents.length ? packet.safetyEvents.map((e) => [clean(e.category) || 'Safety Event', clean(e.outcome) || 'Recorded', `${clean(e.description) || 'No description.'}${e.immediate_actions_taken ? ` Immediate actions: ${e.immediate_actions_taken}` : ''} ${postIncidentSummary(e.post_incident_checklist)}${clean(e.post_incident_notes) ? ` Notes: ${clean(e.post_incident_notes)}` : ''}`, e.faa_report_deadline ? `Report due ${formatDate(e.faa_report_deadline)}${e.faa_reported_at ? `; filed ${formatDate(e.faa_reported_at)}; reference ${clean(e.faa_report_reference) || 'not recorded'}` : '; not marked filed'}` : 'No reportability threshold identified']) : [['None', 'None', 'No safety events recorded.', 'Not applicable']])], [75, 75, 210, 127]);
  if (packet.compliance.correctiveActions.length) {
    renderer.section('CORRECTIVE ACTIONS', 'Actions raised from this job\'s safety events and reports, as of packet generation.');
    renderer.table([['Action', 'Title', 'Status', 'Due / Closed'], ...packet.compliance.correctiveActions.map((action) => [
      `CA-${String(action.action_number).padStart(3, '0')}`,
      clean(action.title) || 'Corrective action',
      clean(action.status) || 'Open',
      action.verified_at ? `Verified ${formatDate(action.verified_at)}` : action.cancelled_at ? `Cancelled ${formatDate(action.cancelled_at)}` : action.due_date ? `Due ${formatDate(action.due_date)}` : 'No due date',
    ])], [60, 237, 90, 100]);
  }
  const documentationPhotos = packetPhotos.filter((photo) => !photo.hazardId);
  if (documentationPhotos.length) renderPhotoDocumentation(renderer, pdf, documentationPhotos);
  renderer.section('CLOSEOUT SUMMARY');
  renderer.keyValueTable([['Operation Result', clean(packet.closeout?.operation_result) || 'Not completed'], ['Closeout Narrative', clean(packet.closeout?.deviation_narrative) || 'No closeout narrative was provided.'], ['Completion Date', formatDate(packet.closeout?.updated_at) || 'Not recorded']]);
  if (packet.documents.length) { renderer.section('GENERATED DOCUMENTS / ATTACHMENTS SUMMARY'); renderer.bullets(packet.documents.map((d) => `${getPacketDocumentLabel(d.document_type)} - ${d.display_file_name || d.file_name || 'Generated document'}`)); }
  await renderChemicalReferenceAppendix(renderer, packet.equipmentAssignments, pdf);

  const blob = pdf.save();
  const fileName = buildJobPacketStorageFileName(packet.job, await getGeneratedDocumentUserId());
  const displayFileName = buildJobPacketDisplayFileName(packet.job);
  downloadBlob(blob, displayFileName);
  try {
    await saveGeneratedDocument({
      blob,
      organizationId: packet.job.organization_id,
      documentType: 'job_packet_pdf',
      recordType: 'job',
      recordId: packet.job.id,
      generatedByUserId: await getGeneratedDocumentUserId(),
      fileName,
      displayFileName,
      formData: {
        job: packet.job,
        assignments: packet.assignments,
        equipmentAssignments: packet.equipmentAssignments,
        safetyEvents: packet.safetyEvents,
        jha: packet.jha,
        preflight: packet.preflight,
        readiness: packet.readiness,
        closeout: packet.closeout,
        overrides: packet.overrides,
        documents: packet.documents,
      },
    });
    return { saved: true };
  } catch (error) { console.error('Unable to save job packet PDF to DroneSMS records.', error); return { saved: false, error }; }
}

/**
 * Performs load job packet for pdf for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
/**
 * The site brief whose suggestions the JHA accepted, as packet rows. A brief that cannot be read leaves the packet as it was
 * before site briefs existed, rather than stopping it.
 */
async function loadAcceptedSiteBrief(snapshotId: string | null): Promise<PacketBriefRows | null> {
  if (!snapshotId) return null;
  const { data, error } = await supabase.from('site_intel_snapshots').select('brief, created_at').eq('id', snapshotId).maybeSingle();
  if (error || !data) return null;
  const row = data as { brief: unknown; created_at: string };
  const brief = row.brief as Partial<SiteBrief> | null;
  if (!brief || brief.version !== 1 || !brief.sections || !brief.authorization || typeof brief.timeZone !== 'string') return null;
  return packetBriefRows(brief as SiteBrief, row.created_at);
}

/** The JHA's accepted site conditions, then what the accepted site brief adds. Empty when neither has anything to show. */
export function buildSiteConditionRows(jha: Pick<JobPacketJha, 'wind_speed' | 'weather' | 'visibility' | 'weather_conditions'> | null, brief: PacketBriefRows | null): Array<[string, string]> {
  const recorded = (value: unknown) => clean(value === null || value === undefined ? '' : String(value));
  const jhaRows: Array<[string, string]> = jha ? [
    ['Wind Speed (MPH)', recorded(jha.wind_speed) || 'Not recorded'],
    ['Weather', recorded(jha.weather) || 'Not recorded'],
    ['Visibility', recorded(jha.visibility) || 'Not recorded'],
    ['Weather Conditions', recorded(jha.weather_conditions) || 'Not recorded'],
  ] : [];
  const anyRecorded = jha ? [jha.wind_speed, jha.weather, jha.visibility, jha.weather_conditions].some((value) => recorded(value)) : false;
  if (!anyRecorded && !brief) return [];
  return [...jhaRows, ...(brief?.conditions ?? [])];
}

type JobPacketFlight = { flight_number: number; takeoff_at: string; duration_minutes: number | string; had_anomaly: boolean; anomaly_description: string | null; pilot: { full_name: string | null } | null; aircraft: { name: string | null } | null };

/**
 * Loads training, qualifications, and flights for the packet's crew section.
 * Fallback/error behavior: These sections are supplementary, so a failed read leaves them empty instead of blocking the packet.
 */
async function loadCrewTrainingForPacket(jobId: string, assignments: JobPacketPersonnelAssignment[]) {
  const personnelIds = Array.from(new Set(assignments.map((assignment) => assignment.personnel?.id).filter((id): id is string => Boolean(id))));
  const [recordsResult, qualificationsResult, flightsResult] = await Promise.all([
    personnelIds.length
      ? supabase.from('training_records').select('id,personnel_id,course_name,training_category,aircraft_class,status,due_date,completed_on,completion_evidence,expires_on,validated_at,created_at').in('personnel_id', personnelIds).in('status', ['Assigned', 'Completed', 'Validated'])
      : Promise.resolve({ data: [], error: null }),
    personnelIds.length
      ? supabase.from('pilot_qualifications').select('id,personnel_id,aircraft_class,tier,max_wind_mph,notes,granted_at,revoked_at,revoke_reason').in('personnel_id', personnelIds).is('revoked_at', null)
      : Promise.resolve({ data: [], error: null }),
    supabase.from('job_flights').select('flight_number, takeoff_at, duration_minutes, had_anomaly, anomaly_description, pilot:personnel!pilot_personnel_id(full_name), aircraft:equipment!aircraft_equipment_id(name)').eq('job_id', jobId).is('voided_at', null).order('takeoff_at', { ascending: true }),
  ]);
  const crew = assignments.flatMap((assignment) => assignment.personnel ? [{
    personnelId: assignment.personnel.id,
    name: clean(assignment.personnel.full_name) || 'Personnel record unavailable',
    jobRole: clean(assignment.assigned_role) || clean(assignment.personnel.role) || 'Crew',
    person: { role: assignment.personnel.role ?? '', part_107_certificate_number: assignment.personnel.part_107_certificate_number, part_107_expiration_date: assignment.personnel.part_107_expiration_date, training_expiration_date: assignment.personnel.training_expiration_date },
  }] : []);
  return {
    rows: crewTrainingRows(crew, (recordsResult.error ? [] : recordsResult.data ?? []) as TrainingRecord[], (qualificationsResult.error ? [] : qualificationsResult.data ?? []) as Qualification[]),
    flights: (flightsResult.error ? [] : flightsResult.data ?? []) as unknown as JobPacketFlight[],
  };
}

type JobPacketAuthorization = { reference_number: string; authorization_type: string; title: string; conditions: string | null; effective_on: string; expires_on: string | null; revoked_at: string | null };
type JobPacketCorrectiveAction = { action_number: number; title: string; status: string; due_date: string | null; verified_at: string | null; cancelled_at: string | null };

/**
 * Loads linked authorizations, insurance in force on the job date, and the job's corrective actions.
 * Fallback/error behavior: These sections are supplementary, so a failed read leaves them empty instead of blocking the packet.
 */
async function loadComplianceForPacket(jobId: string, clientName: string | null, plannedDate: string | null) {
  const jobDate = plannedDate ?? localToday();
  const [linkResult, policyResult, insuredResult, actionResult] = await Promise.all([
    supabase.from('job_authorizations').select('operating_authorizations(reference_number, authorization_type, title, conditions, effective_on, expires_on, revoked_at)').eq('job_id', jobId),
    supabase.from('insurance_policies').select('id, coverage_type, carrier, policy_number, per_occurrence_limit, aggregate_limit, effective_on, expires_on, notes, archived_at'),
    supabase.from('insurance_additional_insureds').select('id, policy_id, client_name, endorsement_reference, removed_at'),
    supabase.from('corrective_actions').select('action_number, title, status, due_date, verified_at, cancelled_at').eq('job_id', jobId).order('action_number', { ascending: true }),
  ]);
  const authorizations = (linkResult.error ? [] : (linkResult.data ?? []) as unknown as { operating_authorizations: JobPacketAuthorization | null }[])
    .flatMap((row) => (row.operating_authorizations ? [row.operating_authorizations] : []));
  return {
    authorizations,
    insurance: insuranceForJob((policyResult.error ? [] : policyResult.data ?? []) as InsurancePolicy[], (insuredResult.error ? [] : insuredResult.data ?? []) as AdditionalInsured[], clientName, jobDate),
    jobDate,
    correctiveActions: (actionResult.error ? [] : actionResult.data ?? []) as JobPacketCorrectiveAction[],
  };
}

async function loadJobPacketForPdf(jobId: string) {
  const [jobResult, assignmentsResult, equipmentResult, safetyResult, jhaResult, preflightResult, readinessResult, closeoutResult, documentsResult, photosResult, overridesResult] = await Promise.all([
    supabase.from('jobs').select('id, organization_id, user_id, name, service_type, location, planned_date, status, source_proposal_id, source_proposal_number, client_name, site_address').eq('id', jobId).single(),
    supabase.from('job_personnel').select('assigned_role, personnel:personnel_id(id, full_name, role, part_107_certificate_number, part_107_expiration_date, training_expiration_date, status)').eq('job_id', jobId).order('created_at', { ascending: true }),
    supabase.from('job_equipment').select('equipment:equipment_id(name, equipment_type, status, make, product_category, typical_mix_ratio, application_notes, equipment_reference_documents(document_type, file_name, display_file_name, storage_path, mime_type, created_at))').eq('job_id', jobId).order('created_at', { ascending: true }),
    supabase.from('job_safety_events').select('category, description, immediate_actions_taken, outcome, created_at, occurred_at, faa_report_deadline, faa_reported_at, faa_report_reference, post_incident_checklist, post_incident_notes').eq('job_id', jobId).order('created_at', { ascending: false }),
    supabase.from('jha_assessments').select('status, safety_manager_name, safety_manager_role_label, safety_manager_reviewed_at, safety_manager_review_stale, rpic_name, rpic_role_label, rpic_accepted_at, rpic_acceptance_stale, faa_airspace_class, laanc_required, relevant_airport_heliport, nearby_airport_heliport, known_airspace_restrictions, additional_authorization_required, nearest_hospital, emergency_facility_address, crew_briefed, controls_in_place, certified_at, hazard_entries, ppe_requirements, runoff_risk, containment_plan, water_body_proximity, secondary_containment_in_place, reclamation_method, reclamation_volume_estimate, disposal_vendor_name_contact, water_body_distance, water_body_type, wind_speed, weather, visibility, weather_conditions, site_brief_snapshot_id').eq('job_id', jobId).maybeSingle(),
    supabase.from('preflight_checklists').select('*').eq('job_id', jobId).maybeSingle(),
    supabase.from('job_operation_readiness').select('approved_at, approval_stale, fitness_for_duty_confirmed, rpic_personnel_id, approved_by_user_id, rpic:personnel!rpic_personnel_id(full_name, email, user_id)').eq('job_id', jobId).maybeSingle(),
    supabase.from('job_operation_closeouts').select('operation_result, deviation_narrative, updated_at').eq('job_id', jobId).maybeSingle(),
    supabase.from('generated_documents').select('document_type, file_name, display_file_name').eq('record_type', 'job').eq('record_id', jobId).is('archived_at', null).neq('document_type', 'job_packet_pdf').order('generated_at', { ascending: false }),
    supabase.from('job_hazard_photos').select('id, hazard_id, hazard_name, photo_url, caption, include_in_packet, created_at').eq('job_id', jobId).eq('include_in_packet', true).is('deleted_at', null).order('created_at', { ascending: true }),
    supabase.from('job_readiness_overrides').select('item_type, item_name, item_date, reason, approved_by_name, approved_at').eq('job_id', jobId).order('approved_at', { ascending: true }),
  ]);
  if (jobResult.error) throw jobResult.error; if (assignmentsResult.error) throw assignmentsResult.error; if (equipmentResult.error) throw equipmentResult.error; if (safetyResult.error) throw safetyResult.error; if (jhaResult.error) throw jhaResult.error; if (preflightResult.error) throw preflightResult.error; if (readinessResult.error) throw readinessResult.error; if (closeoutResult.error) throw closeoutResult.error; if (documentsResult.error) throw documentsResult.error; if (photosResult.error) throw photosResult.error; if (overridesResult.error) throw overridesResult.error;
  const job = jobResult.data as JobPacketRecord;
  const proposal = job.source_proposal_id ? await loadProposalForPdf(job.source_proposal_id).catch(() => null) : null;
  const rawReadiness = readinessResult.data as (OperationReadinessRecord & { approved_by_user_id: string | null; rpic: { full_name: string | null; email: string | null; user_id: string | null } | Array<{ full_name: string | null; email: string | null; user_id: string | null }> | null }) | null;
  const rpic = Array.isArray(rawReadiness?.rpic) ? rawReadiness.rpic[0] : rawReadiness?.rpic;
  let approvedByName = resolveReadinessApproverIdentity(rpic ?? null, rawReadiness?.approved_by_user_id ?? null);
  if (rawReadiness?.approved_by_user_id && !approvedByName) {
    const userResult = await supabase.auth.getUser();
    approvedByName = resolveReadinessApproverIdentity(rpic ?? null, rawReadiness.approved_by_user_id, userResult.data.user);
  }
  const readiness = rawReadiness ? { ...rawReadiness, rpic_name: rpic?.full_name ?? null, approved_by_name: approvedByName } as JobPacketReadiness : null;
  const jha = jhaResult.data as JobPacketJha | null;
  const acceptedBrief = await loadAcceptedSiteBrief(jha?.site_brief_snapshot_id ?? null);
  const assignments = (assignmentsResult.data ?? []) as unknown as JobPacketPersonnelAssignment[];
  const [crewTraining, compliance] = await Promise.all([loadCrewTrainingForPacket(jobId, assignments), loadComplianceForPacket(jobId, job.client_name ?? null, job.planned_date)]);
  return { acceptedBrief, crewTraining, compliance, job, proposal, assignments, equipmentAssignments: (equipmentResult.data ?? []) as unknown as JobPacketEquipmentAssignment[], safetyEvents: (safetyResult.data ?? []) as JobPacketSafetyEvent[], jha, preflight: preflightResult.data as JobPacketPreflight | null, readiness, closeout: closeoutResult.data as JobPacketCloseout | null, documents: (documentsResult.data ?? []) as Array<{document_type: string; file_name: string | null; display_file_name: string | null}>, photos: (photosResult.data ?? []) as JobPacketPhoto[], overrides: (overridesResult.data ?? []) as JobPacketOverride[] };
}


/**
 * Performs render chemical reference appendix for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
async function renderChemicalReferenceAppendix(renderer: ProposalPdfRenderer, assignments: JobPacketEquipmentAssignment[], pdf: PdfBuilder) {
  const documentOrder = ['Safety Data Sheet (SDS)', 'Product Label', 'Technical Data Sheet (TDS)'];
  const documentLabel: Record<string, string> = { 'Safety Data Sheet (SDS)': 'SDS', 'Product Label': 'Product Label', 'Technical Data Sheet (TDS)': 'TDS' };
  const materials = assignments
    .map((assignment) => assignment.equipment)
    .filter((equipment): equipment is NonNullable<JobPacketEquipmentAssignment['equipment']> => equipment?.equipment_type === 'Chemical / Material')
    .map((equipment) => ({
      ...equipment,
      equipment_reference_documents: [...(equipment.equipment_reference_documents ?? [])]
        .sort((left, right) => {
          const leftOrder = documentOrder.includes(left.document_type) ? documentOrder.indexOf(left.document_type) : documentOrder.length;
          const rightOrder = documentOrder.includes(right.document_type) ? documentOrder.indexOf(right.document_type) : documentOrder.length;
          return leftOrder - rightOrder;
        }),
    }))
    .filter((equipment) => equipment.equipment_reference_documents.length > 0);

  if (!materials.length) return;

  renderer.section('CHEMICAL DOCUMENTATION');
  renderer.table(
    [
      ['Product', 'Manufacturer', 'Documents Included'],
      ...materials.map((equipment) => [
        clean(equipment.name) || 'Chemical / Material',
        clean(equipment.make) || 'Not recorded',
        equipment.equipment_reference_documents.map((document) => documentLabel[document.document_type] ?? document.document_type).join(', '),
      ]),
    ],
    [170, 145, 172],
  );

  for (const equipment of materials) {
    for (const document of equipment.equipment_reference_documents) {
      const titleRows: Array<[string, string]> = [
        ['Product Name', clean(equipment.name) || 'Not recorded'],
        ['Manufacturer', clean(equipment.make) || 'Not recorded'],
        ['Document Type', document.document_type],
      ];
      const fileName = clean(document.display_file_name) || clean(document.file_name);
      if (fileName) titleRows.push(['Source Filename', fileName]);

      try {
        const bytes = await downloadEquipmentReferenceDocument(document.storage_path);
        if (isPdfDocument(document, bytes)) {
          renderer.startContentPage();
          renderer.section('CHEMICAL DOCUMENTATION');
          renderer.keyValueTable(titleRows);
          pdf.appendPdfPages(bytes);
          continue;
        }

        const image = await decodeReferenceImage(bytes, document.mime_type, fileName);
        if (image) {
          renderer.imageDocumentPage('CHEMICAL DOCUMENTATION', titleRows, image);
          continue;
        }

        throw new Error('Unsupported reference document format.');
      } catch (error) {
        console.error('Reference document could not be embedded.', { product: equipment.name, documentType: document.document_type, error });
        renderer.startContentPage();
        renderer.section('CHEMICAL DOCUMENTATION');
        renderer.keyValueTable([...titleRows, ['Embedding Status', 'Reference document could not be embedded.']]);
      }
    }
  }
}

/** The proposal's crew, falling back to the proposed RPIC on proposals saved before crew lists. */
function proposalCrewAssignments(proposal: ProposalPdfRecord) {
  const staffing = normalizeProposalPersonnel(proposal.proposal_personnel);
  if (staffing.length) return staffing;
  const name = clean(proposal.proposed_rpic_name) || clean(proposal.proposed_rpic);
  return proposal.proposed_rpic_id && name ? [{ personnel_id: proposal.proposed_rpic_id, personnel_name: name, proposed_role: 'RPIC' }] : [];
}

/**
 * Prints the bid qualification sections chosen on the proposal after its acceptance page, then the certificates of
 * insurance in force when insurance is chosen.
 * Fallback/error behavior: A certificate that cannot be downloaded or embedded is listed with that status instead of
 * stopping the proposal.
 */
async function renderQualificationAppendix(renderer: ProposalPdfRenderer, pdf: PdfBuilder, proposal: ProposalPdfRecord, keys: QualificationSectionKey[]) {
  const data = await loadBidQualificationData({
    today: localToday(),
    clientName: proposal.client_name,
    personnel: proposalCrewAssignments(proposal),
    equipment: normalizeProposalEquipment(proposal.proposal_equipment),
    includeSafetyRecord: keys.includes('safety_record'),
  });
  renderer.startContentPage();
  renderer.majorSection('QUALIFICATIONS');
  for (const section of buildQualificationSections(keys, data)) {
    renderer.section(section.title, section.subtitle, 60);
    for (const block of section.blocks) {
      if (block.kind === 'table') renderer.table(block.rows, block.widths, { avoidSingleRowContinuation: true });
      else if (block.kind === 'keyValue') renderer.keyValueTable(block.rows);
      else if (block.kind === 'paragraph') renderer.paragraph(block.text, 10);
      else renderer.bullets(block.items);
    }
  }
  for (const policy of certificatesToAppend(keys, data)) {
    const rows: Array<[string, string]> = [
      ['Coverage', policy.coverage_type],
      ['Carrier / Policy', `${policy.carrier} · ${policy.policy_number}`],
      ['Policy Period', `${policy.effective_on} to ${policy.expires_on}`],
    ];
    try {
      const { data: file, error } = await supabase.storage.from(INSURANCE_CERTIFICATE_BUCKET).download(policy.certificate_path as string);
      if (error || !file) throw error ?? new Error('The certificate download returned no data.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytesToBinaryString(bytes.slice(0, 5)) === '%PDF-') {
        renderer.startContentPage();
        renderer.section('CERTIFICATE OF INSURANCE');
        renderer.keyValueTable(rows);
        pdf.appendPdfPages(bytes);
        continue;
      }
      const image = await decodeReferenceImage(bytes, policy.certificate_mime_type ?? null, policy.certificate_file_name ?? '');
      if (!image) throw new Error('Unsupported certificate format.');
      renderer.imageDocumentPage('CERTIFICATE OF INSURANCE', rows, image);
    } catch (error) {
      console.error('Certificate of insurance could not be embedded.', { policy: policy.id, error });
      renderer.startContentPage();
      renderer.section('CERTIFICATE OF INSURANCE');
      renderer.keyValueTable([...rows, ['Certificate', 'Could not be attached; available on request.']]);
    }
  }
}

/**
 * Performs download equipment reference document for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
async function downloadEquipmentReferenceDocument(storagePath: string | null) {
  if (!storagePath) throw new Error('Missing equipment reference document storage path.');
  const { data, error } = await supabase.storage.from('equipment-reference-documents').download(storagePath);
  if (error) throw error;
  if (!data) throw new Error('Equipment reference document download returned no data.');
  return new Uint8Array(await data.arrayBuffer());
}

/**
 * Determines is pdf document for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function isPdfDocument(document: JobPacketEquipmentReferenceDocument, bytes: Uint8Array) {
  const mimeType = document.mime_type?.toLowerCase() ?? '';
  const fileName = `${document.display_file_name ?? ''} ${document.file_name ?? ''}`.toLowerCase();
  return mimeType.includes('pdf') || fileName.includes('.pdf') || bytesToBinaryString(bytes.slice(0, 5)) === '%PDF-';
}

/**
 * Performs decode reference image for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
async function decodeReferenceImage(bytes: Uint8Array, mimeType: string | null, fileName: string) {
  const jpegDimensions = readJpegDimensions(bytes);
  if (jpegDimensions) return { ...jpegDimensions, bytes };

  const normalizedMimeType = mimeType || (fileName.toLowerCase().endsWith('.png') ? 'image/png' : fileName.toLowerCase().endsWith('.webp') ? 'image/webp' : '');
  if (!normalizedMimeType.startsWith('image/')) return null;

  const blob = new Blob([new Uint8Array(bytes)], { type: normalizedMimeType });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const jpegBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!jpegBlob) return null;
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const dimensions = readJpegDimensions(jpegBytes);
  return dimensions ? { ...dimensions, bytes: jpegBytes } : null;
}

/**
 * Computes build closeout cover rows for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildCloseoutCoverRows(packet: Awaited<ReturnType<typeof loadJobPacketForPdf>>, proposal: ProposalPdfRecord, organization: OrganizationSettings | null): Array<[string, string]> {
  return [
    ['Project / Job Name', clean(packet.job.name)],
    ['Client', clean(packet.job.client_name) || clean(proposal.client_name)],
    ['Organization', companyNameFor(organization)],
    ['Site / Property Address', clean(packet.job.site_address) || clean(packet.job.location) || clean(proposal.site_address)],
    ['Service Type', clean(packet.job.service_type) || clean(proposal.service_type)],
    ['Proposal Number', clean(proposal.proposal_number) || clean(packet.job.source_proposal_number)],
    ['Planned Date', formatDate(packet.job.planned_date)],
    ['Completion Date', formatDate(packet.closeout?.updated_at)],
    ['Prepared By / Operator', preparedByDisplay(proposal, organization)],
    ['Generated Date', formatDate(new Date().toISOString())],
  ].filter((row): row is [string, string] => Boolean(row[1]));
}

/**
 * Computes get job hazard entries for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function getJobHazardEntries(jha: JobPacketJha | null) {
  return Array.isArray(jha?.hazard_entries) ? (jha.hazard_entries as Array<Record<string, unknown>>) : [];
}

/**
 * Performs load packet photo images for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
async function loadPacketPhotoImages(photos: JobPacketPhoto[]): Promise<PacketPhotoImage[]> {
  const loaded = await Promise.all(photos.map(async (photo) => {
    try {
      const { data } = await supabase.storage.from('job-evidence-photos').createSignedUrl(photo.photo_url, 60 * 60);
      const response = await fetch(data?.signedUrl ?? supabase.storage.from('job-evidence-photos').getPublicUrl(photo.photo_url).data.publicUrl);
      if (!response.ok) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const dimensions = readJpegDimensions(bytes);
      if (!dimensions) return null;
      return { ...dimensions, bytes, id: photo.id, caption: photo.caption, timestamp: photo.created_at, hazardId: photo.hazard_id, hazardName: photo.hazard_name, photoUrl: photo.photo_url, category: photo.category ?? null };
    } catch (error) {
      console.warn('Unable to load packet evidence photo.', error);
      return null;
    }
  }));
  return loaded.filter(Boolean) as PacketPhotoImage[];
}

/**
 * Computes read jpeg dimensions for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function readJpegDimensions(bytes: Uint8Array): Pick<PdfImage, 'width' | 'height'> | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    const length = (bytes[offset + 2] << 8) + bytes[offset + 3];
    if (marker >= 0xc0 && marker <= 0xc3) return { height: (bytes[offset + 5] << 8) + bytes[offset + 6], width: (bytes[offset + 7] << 8) + bytes[offset + 8] };
    offset += 2 + length;
  }
  return null;
}

/**
 * Computes build closeout table of contents for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildCloseoutTableOfContents(packet: Awaited<ReturnType<typeof loadJobPacketForPdf>>, photos: PacketPhotoImage[]): TocGroup[] {
  const environmentalRows = buildEnvironmentalRows(packet.jha);
  return [
    { title: 'PROPOSAL', items: ['Executive Summary', 'Scope of Work', 'Personnel', 'Equipment', 'Preliminary Hazard Assessment', 'Airspace Review', 'Pricing', 'Acceptance'] },
    { title: 'COMPLETED JOB RECORD', items: ['Job Information', 'Crew Assignment', 'Crew Training & Qualifications', 'Flight Log', 'Authorizations', 'Insurance', 'Equipment Assignment', ...(getJobHazardEntries(packet.jha).length ? ['JHA Summary'] : []), 'Emergency Planning / Crew Briefing', ...(photos.some((photo) => photo.hazardId) ? ['Hazard Mitigation Verification Photos'] : [])] },
    { title: 'CLOSEOUT & SUPPORTING DOCUMENTATION', items: [...(environmentalRows.length ? ['Environmental Controls'] : []), ...(buildSiteConditionRows(packet.jha, packet.acceptedBrief).length ? ['Site Conditions'] : []), 'Airspace Review', 'Preflight Checklist', 'Ready to Operate', ...(packet.overrides.length ? ['Safety Manager Overrides'] : []), 'Safety Events', ...(packet.compliance.correctiveActions.length ? ['Corrective Actions'] : []), ...(photos.some((photo) => !photo.hazardId) ? ['Photo Documentation'] : []), 'Closeout Summary', ...(packet.documents.length ? ['Generated Documents / Attachments Summary'] : []), ...(packet.equipmentAssignments.some((assignment) => assignment.equipment?.equipment_type === 'Chemical / Material' && assignment.equipment.equipment_reference_documents?.some((document) => document.document_type === 'Safety Data Sheet (SDS)')) ? ['Chemical Documentation'] : [])] },
  ];
}

/**
 * Renders the render jha summary interface and coordinates its user interactions.
 * Fallback/error behavior: Loading, empty, validation, and service-error states are delegated to the component UI and its page-level handlers.
 */
function renderJhaSummary(renderer: ProposalPdfRenderer, pdf: PdfBuilder, jha: JobPacketJha | null, photos: PacketPhotoImage[]) {
  const entries = getJobHazardEntries(jha);
  if (!entries.length) {
    renderer.table([['Hazard', 'Category', 'Mitigation', 'Control Owner'], ['No hazards documented', 'Not recorded', 'No JHA hazards or mitigations were documented.', 'Not assigned']], [125, 75, 207, 80]);
    return;
  }
  entries.forEach((entry, index) => {
    const hazardId = clean(String(entry.id ?? ''));
    const hazardName = clean(String(entry.description ?? entry.hazard ?? '')) || `Hazard ${index + 1}`;
    renderer.table([['Hazard', 'Category', 'Mitigation', 'Control Owner'], [hazardName, clean(String(entry.category ?? '')) || 'Operational', clean(String(entry.mitigation ?? entry.controls ?? '')) || 'Mitigation not recorded.', clean(String(entry.owner ?? '')) || 'Not assigned']], [125, 75, 207, 80]);
    const hazardPhotos = photos.filter((photo) => photo.hazardId === hazardId || (!photo.hazardId && false));
    if (hazardPhotos.length) renderPhotoGrid(renderer, pdf, 'Verification Photos', hazardPhotos);
  });
}

/**
 * Performs render photo documentation for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function renderPhotoDocumentation(renderer: ProposalPdfRenderer, pdf: PdfBuilder, photos: PacketPhotoImage[]) {
  renderer.section('PHOTO DOCUMENTATION');
  renderPhotoGrid(renderer, pdf, 'General Documentation', photos);
}

/**
 * Performs render photo grid for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function renderPhotoGrid(renderer: ProposalPdfRenderer, pdf: PdfBuilder, title: string, photos: PacketPhotoImage[]) {
  renderer.ensureSpace(34);
  (pdf as any).drawText((renderer as any).currentPage, title, MARGIN, (renderer as any).y, { size: 10, font: 'bold', color: BLUE });
  (renderer as any).y -= 18;
  photos.forEach((photo) => {
    renderer.ensureSpace(190);
    const imageName = pdf.addJpegImage(photo);
    const maxWidth = PAGE_WIDTH - MARGIN * 2;
    const maxHeight = 140;
    const ratio = Math.min(maxWidth / photo.width, maxHeight / photo.height);
    const width = photo.width * ratio;
    const height = photo.height * ratio;
    const page = (renderer as any).currentPage as PageState;
    const y = (renderer as any).y - height;
    pdf.drawNamedImage(page, imageName, MARGIN, y, width, height);
    (renderer as any).y = y - 12;
    const caption = clean(photo.caption) || 'Operational evidence photo.';
    (renderer as any).y = pdf.drawWrappedText(page, caption, MARGIN, (renderer as any).y, maxWidth, { size: 8.8, color: NAVY, lineHeight: 11 }) - 2;
    const timestamp = formatPhotoTimestamp(photo.timestamp);
    if (timestamp) (renderer as any).y = pdf.drawWrappedText(page, timestamp, MARGIN, (renderer as any).y, maxWidth, { size: 8, color: GRAY, lineHeight: 10 }) - 10;
  });
}

/**
 * Computes format photo timestamp for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function formatPhotoTimestamp(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date).replace(',', '');
}


export function buildPreflightRows(preflight: JobPacketPreflight | null) {
  if (!preflight) return [['Status', 'Preflight checklist not started.']];
  return [['Status', clean(preflight.status) || 'Draft'], ...buildPreflightPacketRows(preflight)];
}

/**
 * Computes build environmental rows for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildEnvironmentalRows(jha: JobPacketJha | null): Array<[string, string]> {
  if (!jha) return [];
  const metadata = jha.ppe_requirements && typeof jha.ppe_requirements === 'object' && !Array.isArray(jha.ppe_requirements) ? jha.ppe_requirements as Record<string, unknown> : {};
  const categories = Array.isArray(metadata.__environmentalConcernCategories) ? metadata.__environmentalConcernCategories.map(String).filter(Boolean) : [];
  const concern = Boolean(metadata.__environmentalConcern) || categories.length > 0;
  if (!concern && !jha.runoff_risk && !jha.water_body_proximity && !clean(jha.containment_plan)) return [];
  return [...(concern ? [['Environmental Considerations', categories.join(', ') || 'Mission-specific concern documented'] as [string, string]] : []), ...(clean(String(metadata.__environmentalConcernOther ?? '')) ? [['Other Environmental Condition', clean(String(metadata.__environmentalConcernOther))] as [string, string]] : []), ['Runoff Planning', jha.runoff_risk ? 'Documented as applicable' : 'Not marked applicable'], ['Containment Plan', clean(jha.containment_plan) || 'Not recorded'], ['Water Body Proximity', jha.water_body_proximity ? `Yes${jha.water_body_distance ? ` - ${jha.water_body_distance} feet` : ''}${jha.water_body_type ? ` (${jha.water_body_type})` : ''}` : 'Not marked applicable'], ['Secondary Containment', jha.secondary_containment_in_place ? 'In place' : 'Not recorded'], ['Reclamation Method', clean(jha.reclamation_method) || 'Not recorded'], ['Estimated Volume', jha.reclamation_volume_estimate ? `${jha.reclamation_volume_estimate} gallons` : 'Not recorded'], ['Vendor / Contact', clean(jha.disposal_vendor_name_contact) || 'Not recorded']];
}

function buildPacketPlaceholderProposal(job: JobPacketRecord): ProposalPdfRecord { return { id: job.source_proposal_id ?? job.id, organization_id: job.organization_id, user_id: job.user_id ?? '', proposal_number: job.source_proposal_number, proposal_name: job.name, client_name: job.client_name ?? null, contact_name: null, phone: null, email: null, service_type: job.service_type, site_address: job.site_address ?? job.location, description: null, deliverables: null, exclusions: null, proposed_rpic: null, proposed_rpic_id: null, converted_job_id: null, proposed_crew: null, proposed_aircraft: null, proposed_rpic_name: null, proposed_rpic_credentials: null, proposed_rpic_bio: null, airspace_class: null, relevant_airport_heliport: null, known_airspace_restrictions: null, laanc_required: null, additional_authorization_required: null, hazard: null, proposed_mitigation: null, hazard_assessment: [], proposal_equipment: [], proposal_personnel: [], proposal_amount: null, estimated_duration: null, payment_terms: null, valid_until: null, created_at: null }; }
function buildJobPacketStorageFileName(job: JobPacketRecord, userId: string) { const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z'); return `job_packet_pdf-user_${sanitizeFileName(userId)}-${timestamp}-${crypto.randomUUID()}-${sanitizeFileName(job.name)}.pdf`; }
/**
 * Computes build job packet display file name for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildJobPacketDisplayFileName(job: JobPacketRecord) { const jobNumber = clean(job.source_proposal_number); const jobName = sanitizeFileName(job.name).replace(/-/g, ' '); return jobNumber ? `JOB-${jobNumber} - ${jobName} - Closeout Packet.pdf` : `${jobName} - Closeout Packet.pdf`; }
/**
 * Computes get packet document label for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function getPacketDocumentLabel(type: string) { return type === 'proposal_pdf' ? 'Proposal PDF' : type === 'job_packet_pdf' ? 'Job Packet PDF' : type.replace(/_/g, ' '); }

/**
 * Computes get generated document user id for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
async function getGeneratedDocumentUserId() {
  const { data: sessionData } = await supabase.auth.getSession();
  const sessionUserId = sessionData.session?.user.id;
  if (sessionUserId) return sessionUserId;

  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) {
    throw new Error('You must be signed in to save proposal documents.');
  }
  return userId;
}

/**
 * Computes build proposal pdf file name for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildProposalPdfFileName(proposal: ProposalPdfRecord, userId: string) {
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const randomId = crypto.randomUUID();
  return `proposal_pdf-user_${sanitizeFileName(userId)}-${timestamp}-${randomId}-${sanitizeFileName(proposalNumber(proposal))}.pdf`;
}

/**
 * Computes build proposal pdf display file name for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildProposalPdfDisplayFileName(proposal: ProposalPdfRecord) {
  const number = sanitizeFileName(proposalNumber(proposal));
  const client = sanitizeFileName(proposal.client_name ?? '');
  return client ? `${number} - ${client}.pdf` : `${number}.pdf`;
}

/**
 * Performs retain proposal pdf for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
async function retainProposalPdf(
  blob: Blob,
  fileName: string,
  displayFileName: string,
  proposal: ProposalPdfRecord,
) {
  await saveGeneratedDocument({
    blob,
    organizationId: proposal.organization_id,
    documentType: 'proposal_pdf',
    recordType: 'proposal',
    recordId: proposal.id,
    generatedByUserId: await getGeneratedDocumentUserId(),
    fileName,
    displayFileName,
    formData: { ...proposal },
  });
}

/**
 * Performs load proposal for pdf for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
async function loadProposalForPdf(proposalId: string) {
  const { data, error } = await supabase
    .from('proposals')
    .select('id, organization_id, user_id, proposal_number, proposal_name, client_name, contact_name, phone, email, service_type, site_address, description, deliverables, exclusions, proposed_rpic, proposed_rpic_id, converted_job_id, proposed_crew, proposed_aircraft, proposed_rpic_name, proposed_rpic_credentials, proposed_rpic_bio, airspace_class, relevant_airport_heliport, known_airspace_restrictions, laanc_required, additional_authorization_required, hazard, proposed_mitigation, hazard_assessment, proposal_equipment, proposal_personnel, proposal_amount, estimated_duration, payment_terms, valid_until, created_at, qualification_sections')
    .eq('id', proposalId)
    .is('deleted_at', null)
    .single();

  if (error) throw error;
  return data as ProposalPdfRecord;
}

/**
 * Performs load logo image for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
async function loadLogoImage(organization: OrganizationSettings | null): Promise<PdfImage | null> {
  const url = getOrganizationLogoUrl(organization);
  if (!url) return null;

  try {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Unable to load logo.'));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    const maxDimension = 800;
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const bytes = dataUrlToBytes(dataUrl);
    return { bytes, width: canvas.width, height: canvas.height };
  } catch {
    return null;
  }
}

async function loadProposalOperationalPersonnel(proposal: ProposalPdfRecord): Promise<ProposalOperationalPersonnel[]> {
  return proposalOperationalPersonnel(proposal);
}

function proposalOperationalPersonnel(proposal: ProposalPdfRecord): ProposalOperationalPersonnel[] {
  const staffing = normalizeProposalPersonnel(proposal.proposal_personnel);
  if (staffing.length) return staffing.map((assignment) => ({ personnelId: assignment.personnel_id, name: assignment.personnel_name, role: assignment.proposed_role, qualificationsSummary: assignment.qualifications_summary }));
  const name = clean(proposal.proposed_rpic_name) || clean(proposal.proposed_rpic);
  return proposal.proposed_rpic_id || name ? [{ personnelId: proposal.proposed_rpic_id, name, role: 'RPIC' }] : [];
}

function buildExecutiveSummary(proposal: ProposalPdfRecord, organization: OrganizationSettings | null, personnelLanguage = buildProposalPersonnelLanguage(proposalOperationalPersonnel(proposal)), displayedRpicName?: string) {
  const operatorName = companyNameFor(organization);
  const contactName = clean(proposal.contact_name) || 'your team';
  const clientName = clean(proposal.client_name) || 'your organization';
  const siteAddress = clean(proposal.site_address) || 'the identified property or operating area';
  const serviceDescription = withLeadingArticle(lowerFirst(buildServiceDescription(proposal).replace(/\.$/, '')));
  const validThrough = formatLongDate(proposal.valid_until) || 'the validity date stated in this proposal';
  const rpicName = displayedRpicName ?? (clean(proposal.proposed_rpic_name) || clean(proposal.proposed_rpic));

  const qualifications = `${personnelLanguage.executiveSummaryQualification(rpicName, operatorName)} Our aerial approach provides safe, efficient access to the work area while reducing the need for personnel to operate from elevated, difficult-to-access, or otherwise hazardous positions.`;

  return [
    `${operatorName} is pleased to submit this proposal to ${contactName} at ${clientName} for ${serviceDescription} at ${siteAddress}. Our goal is to deliver professional, well-documented results while keeping the engagement safe, efficient, and minimally disruptive to people and property.`,
    qualifications,
    `Upon completion, ${clientName} will receive documentation prepared according to the accepted scope and site conditions. This proposal is valid through ${validThrough}. We are ready to move forward upon your authorization and will follow up within one business day to confirm scheduling.`,
  ].join('\n\n');
}

/**
 * Computes build service description for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildServiceDescription(proposal: ProposalPdfRecord) {
  return toNounPhrase(clean(proposal.description) || clean(proposal.service_type)) || 'Aerial services to be confirmed with the client.';
}

/**
 * Computes to noun phrase for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function toNounPhrase(serviceDescription: string) {
  const value = clean(serviceDescription).replace(/^\s*[^-–—:]{2,80}\s*[-–—:]\s+/, '').trim();
  return value || clean(serviceDescription);
}

/**
 * Computes lower first for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function lowerFirst(value: string) {
  if (!value) return value;
  return value.charAt(0).toLowerCase() + value.slice(1);
}

/**
 * Computes with leading article for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function withLeadingArticle(value: string) {
  if (!value || /^(the|a|an)\s+/i.test(value)) return value;
  return `the ${value}`;
}

/**
 * Computes build deliverables for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildDeliverables(proposal: ProposalPdfRecord) {
  return clean(proposal.deliverables) || getProposalScopeDefaults(proposal.service_type).deliverables;
}

/**
 * Computes build exclusions for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildExclusions(proposal: ProposalPdfRecord) {
  return clean(proposal.exclusions) || getProposalScopeDefaults(proposal.service_type).exclusions;
}



/**
 * Implements proposal service commitment for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function proposalServiceCommitment(organization: OrganizationSettings | null) {
  // Print exactly what Settings shows; the operator owns this language.
  return clean(organization?.serviceCommitment);
}

/**
 * Computes build company credentials for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildCompanyCredentials(organization: OrganizationSettings | null) {
  const credentials = [organization?.isLicensed ? 'Licensed' : '', organization?.isInsured ? 'Insured' : '', organization?.isBonded ? 'Bonded' : ''].filter(Boolean);
  return credentials.join(' • ');
}

/**
 * Computes build estimated duration rows for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildEstimatedDurationRows(proposal: ProposalPdfRecord | null): Array<[string, string]> {
  const duration = clean(proposal?.estimated_duration);
  return duration ? [['Estimated Duration', duration]] : [];
}

/**
 * Computes build material rows for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildMaterialRows(proposal: ProposalPdfRecord): TableCell[][] {
  return normalizeProposalEquipment(proposal.proposal_equipment)
    .filter((item) => item.equipment_type === 'Chemical / Material')
    .map((item) => [item.equipment_name, clean(item.purpose)]);
}

/**
 * Computes build equipment rows for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildEquipmentRows(proposal: ProposalPdfRecord): TableCell[][] {
  const proposalEquipment = normalizeProposalEquipment(proposal.proposal_equipment);
  if (!proposalEquipment.length) {
    return [[clean(proposal.proposed_aircraft) || 'Aircraft/equipment to be assigned before deployment', clean(proposal.service_type) || 'Commercial UAS operation']];
  }

  return proposalEquipment.map((item) => {
    const makeModel = [item.make, item.model].filter(Boolean).join(' ').trim();
    const equipmentName = makeModel ? `${item.equipment_name} — ${makeModel}` : item.equipment_name;
    return [equipmentName, clean(item.purpose) || 'Purpose to be confirmed before deployment'];
  });
}

/**
 * Computes build hazard rows for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildHazardRows(proposal: ProposalPdfRecord): TableCell[][] {
  const hazards = normalizeSelectedHazards(proposal.hazard_assessment);
  if (!hazards.length) {
    return [['Preliminary hazards', 'General', clean(proposal.proposed_mitigation) || 'Final hazards verified before flight.']];
  }

  const displayedHazards = hazards
    .map((hazard) => [getSelectedHazardName(hazard), hazard.category || 'General', clean(hazard.mitigation)] as TableCell[])
    .filter((row) => clean(String(row[2] ?? '')));

  return displayedHazards.length ? displayedHazards : [['Preliminary hazards', 'General', clean(proposal.proposed_mitigation) || 'Final hazards verified before flight.']];
}

/**
 * Computes build airspace findings for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function buildAirspaceFindings(proposal: ProposalPdfRecord) {
  if (proposal.laanc_required === true) {
    return 'LAANC authorization will be requested prior to operations. Final airspace conditions will be confirmed during mission planning.';
  }

  if (proposal.additional_authorization_required === true) {
    return 'Additional authorization may be required prior to operations. Final airspace conditions will be confirmed during mission planning.';
  }

  return 'No additional airspace authorization is anticipated based on the information available at proposal stage. Airspace conditions will be re-verified during mission planning and on the day of operations.';
}

/**
 * Implements company name for for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function companyNameFor(organization: OrganizationSettings | null) {
  return clean(organization?.companyName) || 'Company Name Not Provided';
}

/**
 * Implements client display for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function clientDisplay(proposal: ProposalPdfRecord) {
  const contact = clean(proposal.contact_name);
  const company = clean(proposal.client_name);
  if (contact && company && contact !== company) return `${contact}, ${company}`;
  return contact || company || 'client to be confirmed';
}

/**
 * Implements prepared by display for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function preparedByDisplay(proposal: ProposalPdfRecord, organization: OrganizationSettings | null) {
  return clean(proposal.proposed_rpic_name) || clean(proposal.proposed_rpic) || companyNameFor(organization);
}

/**
 * Implements organization address for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function organizationAddress(organization: OrganizationSettings | null) {
  return clean(organization?.address) || 'Company address not provided in Settings';
}

/**
 * Implements organization contact for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function organizationContact(organization: OrganizationSettings | null) {
  const website = clean(organization?.website);
  return [clean(organization?.phone), clean(organization?.email), website].filter(Boolean).join(' | ') || 'Company contact details not provided in Settings';
}

/**
 * Implements proposal subtitle for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function proposalSubtitle(proposal: ProposalPdfRecord) {
  const serviceType = clean(proposal.service_type);
  if (!serviceType) return 'Commercial UAS Operations Proposal';
  if (serviceType.toLowerCase().includes('clean')) return 'Drone-Based Exterior Cleaning';
  if (serviceType.toLowerCase().includes('thermal')) return 'Drone-Based Thermal Inspection';
  return serviceType;
}

/**
 * Implements proposal number for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function proposalNumber(proposal: Pick<ProposalPdfRecord, 'proposal_number' | 'id'>) {
  return clean(proposal.proposal_number) || proposal.id.slice(0, 8).toUpperCase();
}

/**
 * Implements boolean display for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function booleanDisplay(value: boolean | null) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  return PLACEHOLDER;
}

/**
 * Computes clean for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function clean(value: string | null | undefined) {
  return value?.trim() ?? '';
}

function formatAttestationDateTime(value: string) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function formatDate(value: string | null | undefined) {
  return formatProposalDate(value, { month: '2-digit', day: '2-digit', year: 'numeric' });
}

/**
 * Computes format long date for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function formatLongDate(value: string | null | undefined) {
  return formatProposalDate(value, { month: 'long', day: 'numeric', year: 'numeric' });
}

/**
 * Computes format proposal date for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function formatProposalDate(value: string | null | undefined, options: Intl.DateTimeFormatOptions) {
  if (!value) return '';
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);

  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (Number.isNaN(date.getTime())) return value.slice(0, 10);
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(date);
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return new Intl.DateTimeFormat('en-US', options).format(date);
}

/**
 * Implements currency for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function currency(value: number | string | null) {
  if (value === null || value === undefined || value === '') return '';
  const amount = typeof value === 'number' ? value : Number(value);
  if (Number.isNaN(amount)) return String(value);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);
}

/**
 * Computes hex to rgb for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function hexToRgb(hex: string) {
  const value = hex.replace('#', '');
  return { r: parseInt(value.slice(0, 2), 16) / 255, g: parseInt(value.slice(2, 4), 16) / 255, b: parseInt(value.slice(4, 6), 16) / 255 };
}

/**
 * Computes format number for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function formatNumber(value: number) {
  return Number(value.toFixed(3)).toString();
}

/**
 * Computes to pdf text for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function toPdfText(value: string) {
  return value
    .replace(/·/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E•]/g, '');
}

/**
 * Computes normalize table cell text for the surrounding workflow.
 * Fallback/error behavior: Missing optional input uses the defaults defined in the function; unexpected input or runtime failures propagate unless explicitly normalized.
 */
function normalizeTableCellText(value: TableCell) {
  return String(value ?? '').replace(/(?:\u00e2\u00a2|\u00e2\u20ac\u00a2|•)/g, '-');
}

/**
 * Implements pdf text hex for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function pdfTextHex(value: string) {
  let hex = '';
  for (const character of value) {
    const code = character === '•' ? 0x95 : character.charCodeAt(0);
    const byte = code >= 0x20 && code <= 0x7e ? code : code === 0x95 ? code : 0x3f;
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Computes measure text for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function measureText(value: string, size: number) {
  return value.length * size * 0.52;
}

/**
 * Computes wrap text for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function wrapText(value: string, maxWidth: number, size: number) {
  const paragraphs = toPdfText(value || '').split(/\n+/);
  const lines: string[] = [];
  paragraphs.forEach((paragraph) => {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push('');
      return;
    }
    let line = '';
    words.forEach((word) => {
      const candidate = line ? `${line} ${word}` : word;
      if (measureText(candidate, size) <= maxWidth) {
        line = candidate;
      } else {
        if (line) lines.push(line);
        line = word;
      }
    });
    if (line) lines.push(line);
  });
  return lines.length ? lines : [''];
}

/**
 * Computes byte length for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function byteLength(value: string) {
  return new TextEncoder().encode(value).length;
}

/**
 * Implements object byte length for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function objectByteLength(value: PdfObjectValue) {
  return typeof value === 'string' ? byteLength(value) : value.byteLength;
}

/**
 * Implements blob part for object for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function blobPartForObject(value: PdfObjectValue): BlobPart {
  if (typeof value === 'string') return value;
  return value.buffer instanceof ArrayBuffer ? value as Uint8Array<ArrayBuffer> : new Uint8Array(value);
}

/**
 * Computes bytes to binary string for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function bytesToBinaryString(bytes: Uint8Array) {
  let output = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    output += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return output;
}

/**
 * Computes binary string to bytes for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function binaryStringToBytes(value: string) {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) bytes[index] = value.charCodeAt(index) & 0xff;
  return bytes;
}

/**
 * Computes bytes to hex string for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function bytesToHexString(bytes: Uint8Array) {
  let hex = '';
  bytes.forEach((byte) => {
    hex += byte.toString(16).padStart(2, '0');
  });
  return hex;
}

/**
 * Computes data url to bytes for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function dataUrlToBytes(dataUrl: string) {
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Computes sanitize file name for the surrounding workflow.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
function sanitizeFileName(value: string) {
  return value.replace(/[^a-z0-9-]+/gi, '-').replace(/^-|-$/g, '') || 'proposal';
}

/**
 * Performs download blob for the surrounding workflow.
 * Fallback/error behavior: Service, storage, browser, or authentication failures are returned or thrown to the caller for user-visible handling.
 */
function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
