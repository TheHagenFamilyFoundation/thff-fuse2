import {
    Component,
    DestroyRef,
    ElementRef,
    OnInit,
    ViewChild,
    inject,
} from '@angular/core';
import {
    FormControl,
    FormGroup,
    Validators,
} from '@angular/forms';
import { MatSnackBar } from '@angular/material/snack-bar';

import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { debounceTime, finalize } from 'rxjs/operators';

import { CreateOrganizationService } from 'app/core/services/organization/create-organization.service';
import {
    foundedYearSelectOptions,
    foundedYearToSelectValue,
} from 'app/core/utilities/founded-year-options';
import {
    clearOrgFormDraft,
    orgCreateDraftHasMeaningfulContent,
    orgCreateDraftKey,
    readOrgFormDraft,
    writeOrgFormDraft,
} from 'app/core/utilities/org-form-draft.storage';
import { normalizeZipForSave, usZipFormValidators, zipFromApiForForm } from 'app/core/utilities/us-zip';
import { thffEmailValidator, validateEmailOnBlur } from 'app/core/auth/auth-validators';

import { environment } from 'environments/environment';
import { Router } from '@angular/router';
import { FuseLoadingService } from '@fuse/services/loading';

@Component({
    standalone: false,
    selector: 'app-create-organization',
    templateUrl: './create-organization.component.html',
    styleUrls: ['./create-organization.component.scss'],
})
export class CreateOrganizationComponent implements OnInit {
    private readonly destroyRef = inject(DestroyRef);

    @ViewChild('duplicateAlert')
    private duplicateAlertRef?: ElementRef<HTMLElement>;

    apiUrl = environment.apiUrl;

    orgObj: any;

    /** True when create failed with ORG001 (duplicate legal name). */
    isDuplicateOrgError = false;

    /** Existing org legal name returned with ORG001, when available. */
    duplicateExistingLegalName: string | null = null;

    user: any;

    userId: any;

    userEmail: string;

    public groupedForm: FormGroup;

    /** Descending years for “Year founded” (current year → 1800). */
    readonly foundedYearOptions = foundedYearSelectOptions();

    /** True while create API request is in flight (disables actions + shows progress). */
    creating = false;

    /** Local draft feedback (browser-only; survives refresh). */
    draftSaving = false;
    draftSaved = false;
    hasDraft = false;
    private draftSavedFlashTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private createOrganizationService: CreateOrganizationService,
        private router: Router,
        private _fuseLoadingService: FuseLoadingService,
        private _snackBar: MatSnackBar,
    ) {
        this.defaultValues();
    }

    ngOnInit(): void {
        this.getUser();
        this.restoreDraftIfAny();

        this.groupedForm
            .get('legalName')
            ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                this.clearDuplicateError();
            });

        this.groupedForm.valueChanges
            .pipe(debounceTime(800), takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                this.persistDraft();
            });
    }

    get duplicateSupportMailto(): string {
        const name =
            this.duplicateExistingLegalName ||
            this.groupedForm?.get('legalName')?.value ||
            'organization';
        const subject = encodeURIComponent(
            `Duplicate organization help: ${name}`,
        );
        const body = encodeURIComponent(
            `Hello,\n\nI tried to create an organization but the portal says one already exists` +
                (this.duplicateExistingLegalName
                    ? ` ("${this.duplicateExistingLegalName}")`
                    : '') +
                `.\n\nMy account email: ${this.userEmail || ''}\n\nPlease help me get access to the existing organization.\n`,
        );
        return `mailto:support@hagenfamilyfoundation.org?subject=${subject}&body=${body}`;
    }

    onDuplicateAlertDismissed(dismissed: boolean): void {
        if (dismissed) {
            this.clearDuplicateError();
        }
    }

    clearDraft(): void {
        clearOrgFormDraft(this.draftKey);
        this.hasDraft = false;
        this.draftSaved = false;
        this.clearDuplicateError();
        this.groupedForm.reset(
            {
                description: '',
                legalName: '',
                yearFounded: null,
                currentOperatingBudget: 0,
                director: '',
                phone: '',
                contactPerson: '',
                contactPersonTitle: '',
                contactPersonPhoneNumber: '',
                email: '',
                address: '',
                city: '',
                state: '',
                zip: '',
                website: '',
            },
            { emitEvent: false },
        );
        this._snackBar.open('Draft cleared', 'Dismiss', { duration: 3000 });
    }

    //retrieve the user from localStorage
    getUser(): void {
        if (localStorage.getItem('currentUser')) {
            this.user = JSON.parse(localStorage.getItem('currentUser'));
            this.userId = this.user._id;
            this.userEmail = this.user.email;
        } else {
            // not logged in - redirect to home?
            this.router.navigate(['/sign-in']);
        }
    }

    defaultValues(): void {
        this.orgObj = {
            legalName: '',
            yearFounded: null,
            currentOperatingBudget: 0,
            director: '',
            phone: '',
            contactPerson: '',
            contactPersonTitle: '',
            contactPersonPhoneNumber: '',
            email: '',
            address: '',
            city: '',
            state: '',
            zip: '',
            website: '',
        };

        this.initGroupedForm();
    }

    initGroupedForm(): void {
        const req = Validators.required;

        this.groupedForm = new FormGroup({
            description: new FormControl(''),
            legalName: new FormControl(this.orgObj.legalName, req),
            yearFounded: new FormControl(
                foundedYearToSelectValue(this.orgObj.yearFounded),
                req,
            ),
            currentOperatingBudget: new FormControl(
                this.orgObj.currentOperatingBudget,
                [req, Validators.min(1)]
            ),
            director: new FormControl(this.orgObj.director, req),
            phone: new FormControl(this.orgObj.phone, req),
            contactPerson: new FormControl(this.orgObj.contactPerson, req),
            contactPersonTitle: new FormControl(
                this.orgObj.contactPersonTitle,
                req
            ),
            contactPersonPhoneNumber: new FormControl(
                this.orgObj.contactPersonPhoneNumber,
                req
            ),
            email: new FormControl(this.orgObj.email, [req, thffEmailValidator]),
            address: new FormControl(this.orgObj.address, req),
            city: new FormControl(this.orgObj.city, req),
            state: new FormControl(this.orgObj.state, req),
            zip: new FormControl(zipFromApiForForm(this.orgObj.zip), usZipFormValidators()),
            website: new FormControl(this.orgObj.website),
        });
    }

    onEmailBlur(): void {
        validateEmailOnBlur(this.groupedForm);
    }

    private get draftKey(): string {
        return orgCreateDraftKey(this.userId);
    }

    private restoreDraftIfAny(): void {
        const draft = readOrgFormDraft(this.draftKey);
        if (!draft?.form || !orgCreateDraftHasMeaningfulContent(draft.form)) {
            this.hasDraft = false;
            return;
        }
        this.groupedForm.patchValue(draft.form, { emitEvent: false });
        this.hasDraft = true;
        this._snackBar.open('Restored your unsaved organization form', 'Dismiss', {
            duration: 5000,
        });
    }

    private persistDraft(): void {
        if (!this.userId || this.creating) {
            return;
        }
        const form = this.groupedForm.getRawValue() as Record<string, unknown>;
        if (!orgCreateDraftHasMeaningfulContent(form)) {
            clearOrgFormDraft(this.draftKey);
            this.hasDraft = false;
            this.draftSaved = false;
            return;
        }

        this.draftSaving = true;
        try {
            writeOrgFormDraft(this.draftKey, String(this.userId), form);
            this.hasDraft = true;
            this.draftSaved = true;
            if (this.draftSavedFlashTimer) {
                clearTimeout(this.draftSavedFlashTimer);
            }
            this.draftSavedFlashTimer = setTimeout(() => {
                this.draftSaved = false;
            }, 2000);
        } finally {
            this.draftSaving = false;
        }
    }

    private num(v: unknown, fallback = 0): number {
        if (v === '' || v === null || v === undefined) {
            return fallback;
        }
        const n = Number(v);
        return Number.isFinite(n) ? n : fallback;
    }

    private clearDuplicateError(): void {
        this.isDuplicateOrgError = false;
        this.duplicateExistingLegalName = null;

        const legalName = this.groupedForm?.get('legalName');
        if (legalName?.hasError('duplicate')) {
            const { duplicate: _unused, ...rest } = legalName.errors || {};
            legalName.setErrors(Object.keys(rest).length ? rest : null);
        }
    }

    private showDuplicateError(existingLegalName: string | null): void {
        this.isDuplicateOrgError = true;
        this.duplicateExistingLegalName = existingLegalName;

        const legalName = this.groupedForm.get('legalName');
        legalName?.setErrors({ ...(legalName.errors || {}), duplicate: true });
        legalName?.markAsTouched();

        const snackMsg = existingLegalName
            ? `“${existingLegalName}” already exists`
            : 'An organization with this legal name already exists';
        this._snackBar.open(snackMsg, 'Dismiss', { duration: 6000 });

        // Keep a structured alert in-form for recovery steps (toasts alone lose the CTA).
        setTimeout(() => {
            this.duplicateAlertRef?.nativeElement?.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
            });
        });
    }

    createOrg(): void {
        this.groupedForm.markAllAsTouched();
        if (!this.groupedForm.valid) {
            return;
        }

        const v = this.groupedForm.getRawValue();

        this.orgObj = {
            legalName: v.legalName ?? '',
            yearFounded: this.num(v.yearFounded),
            currentOperatingBudget: this.num(v.currentOperatingBudget),
            director: v.director ?? '',
            phone: v.phone ?? '',
            contactPerson: v.contactPerson ?? '',
            contactPersonTitle: v.contactPersonTitle ?? '',
            contactPersonPhoneNumber: v.contactPersonPhoneNumber ?? '',
            email: v.email ?? '',
            address: v.address ?? '',
            city: v.city ?? '',
            state: v.state ?? '',
            zip: normalizeZipForSave(v.zip),
            website: v.website ?? '',
        };

        const body = {
            userId: this.userId,
            orgInfo: this.orgObj,
            description: v.description ?? '',
        };
        this.createOrganization(body);
    }

    cancel(): void {
        this.router.navigate(['/pages/organizations']);
    }

    createOrganization(body): void {
        this.creating = true;
        this.clearDuplicateError();
        this._fuseLoadingService.show();
        this.createOrganizationService
            .createOrganization(body)
            .pipe(
                takeUntilDestroyed(this.destroyRef),
                finalize(() => {
                    this.creating = false;
                }),
            )
            .subscribe({
                next: (result) => {
                    clearOrgFormDraft(this.draftKey);
                    this.hasDraft = false;
                    this.router.navigate([
                        `/pages/organization/${result.org.organizationID}`,
                    ]);
                },
                error: (err) => {
                    this._fuseLoadingService.hide();
                    const code = err?.error?.code;
                    if (code === 'ORG001') {
                        const existingName = err?.error?.existingLegalName;
                        this.showDuplicateError(
                            typeof existingName === 'string' && existingName.trim()
                                ? existingName.trim()
                                : null,
                        );
                        return;
                    }

                    this._snackBar.open(
                        err?.error?.message ?? 'Could not create organization.',
                        'Dismiss',
                        { duration: 5000 },
                    );
                },
            });
    }
}
