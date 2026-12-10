// F8: first-meeting brief (requirements.md 8). Pure code, no AI.
// Inputs are the diagnosis, the service catalog and the observation set. Failures throw.
import {
  AXES,
  MEETING_CHECK_ITEMS,
  SEVERITIES,
  type Axis,
  type Diagnosis,
  type EvidenceRef,
  type MeetingBrief,
  type ObservationItemId,
  type ObservationSet,
  type ServiceCatalog,
  type Severity,
} from './types';

export type MeetingBriefErrorCode = 'no_primary_axis' | 'severity_unassessed' | 'evidence_unconfirmed';

/** Thrown when a brief cannot be built from the given diagnosis. `code` says why. */
export class MeetingBriefError extends Error {
  readonly code: MeetingBriefErrorCode;

  constructor(code: MeetingBriefErrorCode) {
    super(code);
    this.name = 'MeetingBriefError';
    this.code = code;
  }
}

export interface MeetingBriefInput {
  readonly diagnosis: Diagnosis;
  readonly services: ServiceCatalog;
  readonly observations: ObservationSet;
  readonly municipality: string;
}

/** Raw observation value as data (not display text). The adapter localizes it for the screen. */
function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).join(',');
  return String(value);
}

function primaryAxisOf(diagnosis: Diagnosis): Axis {
  const { fit } = diagnosis;
  if (fit.status === 'not_fit' && fit.reason === 'no_candidate') {
    throw new MeetingBriefError('no_primary_axis');
  }
  return fit.primaryAxis;
}

function isSeverity(value: string): value is Severity {
  return (SEVERITIES as readonly string[]).includes(value);
}

function evidenceRefsOf(
  axisEvidence: readonly ObservationItemId[],
  observations: ObservationSet,
): EvidenceRef[] {
  return axisEvidence.map((itemId) => {
    const observation = observations[itemId];
    if (observation.status !== 'confirmed') throw new MeetingBriefError('evidence_unconfirmed');
    return {
      itemId,
      value: formatValue(observation.value),
      evidenceUrl: observation.evidenceUrl,
      observedOn: observation.observedOn,
    };
  });
}

/** The other medium-or-higher axes, grouped as the brief shows them (8): those the service covers, and those it does not. */
export interface SplitSecondaryAxes {
  readonly serviceable: MeetingBrief['secondaryAxes'];
  readonly notServiceable: MeetingBrief['secondaryAxes'];
}

/** Splits the other axes by serviceability. Each axis lands in exactly one group, in its original order. */
export function splitSecondaryAxes(axes: MeetingBrief['secondaryAxes']): SplitSecondaryAxes {
  return {
    serviceable: axes.filter((axis) => axis.serviceable),
    notServiceable: axes.filter((axis) => !axis.serviceable),
  };
}

/** Builds the first-meeting brief: primary axis, its evidence, check items and other medium-or-higher axes. */
export function buildMeetingBrief(input: MeetingBriefInput): MeetingBrief {
  const { diagnosis, services, observations, municipality } = input;
  const primaryAxis = primaryAxisOf(diagnosis);
  const primary = diagnosis.axes[primaryAxis];
  if (!isSeverity(primary.severity)) throw new MeetingBriefError('severity_unassessed');

  const secondaryAxes = AXES.filter((axis) => axis !== primaryAxis).flatMap((axis) => {
    const severity = diagnosis.axes[axis].severity;
    if (severity !== 'medium' && severity !== 'high') return [];
    return [{ axis, severity, serviceable: services.some((service) => service.axis === axis) }];
  });

  return {
    industry: diagnosis.industry,
    municipality,
    primaryAxis,
    primarySeverity: primary.severity,
    primaryEvidence: evidenceRefsOf(primary.evidence, observations),
    checkItems: [...MEETING_CHECK_ITEMS],
    secondaryAxes,
  };
}
