/** Temporary browser drafts for organization create / edit forms (survives refresh). */
export const ORG_CREATE_DRAFT_PREFIX = 'org-create-draft-';
export const ORG_INFO_EDIT_DRAFT_PREFIX = 'org-info-edit-draft-';
export const ORG_FORM_DRAFT_VERSION = 1 as const;

/** Drop drafts older than this (ms). */
export const ORG_FORM_DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export interface OrgFormDraftEnvelope {
    v: typeof ORG_FORM_DRAFT_VERSION;
    savedAt: string;
    userId: string;
    form: Record<string, unknown>;
}

export function orgCreateDraftKey(userId: string | undefined | null): string {
    return `${ORG_CREATE_DRAFT_PREFIX}${userId || 'anon'}`;
}

export function orgInfoEditDraftKey(
    orgInfoOrOrgId: string | undefined | null,
    userId: string | undefined | null,
): string {
    return `${ORG_INFO_EDIT_DRAFT_PREFIX}${orgInfoOrOrgId || 'unknown'}-${userId || 'anon'}`;
}

export function serializeOrgFormDraft(envelope: OrgFormDraftEnvelope): string {
    return JSON.stringify(envelope);
}

export function parseOrgFormDraft(raw: string): OrgFormDraftEnvelope | null {
    try {
        const parsed: unknown = JSON.parse(raw);
        if (
            !parsed ||
            typeof parsed !== 'object' ||
            (parsed as OrgFormDraftEnvelope).v !== ORG_FORM_DRAFT_VERSION ||
            typeof (parsed as OrgFormDraftEnvelope).form !== 'object' ||
            (parsed as OrgFormDraftEnvelope).form === null
        ) {
            return null;
        }
        const e = parsed as OrgFormDraftEnvelope;
        if (typeof e.savedAt !== 'string') {
            return null;
        }
        const age = Date.now() - Date.parse(e.savedAt);
        if (!Number.isFinite(age) || age < 0 || age > ORG_FORM_DRAFT_MAX_AGE_MS) {
            return null;
        }
        return e;
    } catch {
        return null;
    }
}

export function readOrgFormDraft(key: string): OrgFormDraftEnvelope | null {
    const raw = localStorage.getItem(key);
    if (!raw) {
        return null;
    }
    const parsed = parseOrgFormDraft(raw);
    if (!parsed) {
        localStorage.removeItem(key);
        return null;
    }
    return parsed;
}

export function writeOrgFormDraft(
    key: string,
    userId: string,
    form: Record<string, unknown>,
): void {
    const envelope: OrgFormDraftEnvelope = {
        v: ORG_FORM_DRAFT_VERSION,
        savedAt: new Date().toISOString(),
        userId: userId || 'anon',
        form,
    };
    localStorage.setItem(key, serializeOrgFormDraft(envelope));
}

export function clearOrgFormDraft(key: string): void {
    localStorage.removeItem(key);
}

/** True if create-org form has anything worth restoring. */
export function orgCreateDraftHasMeaningfulContent(
    form: Record<string, unknown>,
): boolean {
    const textKeys = [
        'description',
        'legalName',
        'director',
        'phone',
        'contactPerson',
        'contactPersonTitle',
        'contactPersonPhoneNumber',
        'email',
        'address',
        'city',
        'state',
        'zip',
        'website',
    ] as const;
    for (const k of textKeys) {
        const v = form[k];
        if (typeof v === 'string' && v.trim().length > 0) {
            return true;
        }
    }
    if (typeof form.yearFounded === 'number' && form.yearFounded > 0) {
        return true;
    }
    if (
        typeof form.currentOperatingBudget === 'number' &&
        form.currentOperatingBudget > 0
    ) {
        return true;
    }
    return false;
}
