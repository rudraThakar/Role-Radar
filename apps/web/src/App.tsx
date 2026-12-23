import {
  Bookmark,
  Bell,
  BriefcaseBusiness,
  Building2,
  CheckCircle2,
  Clock3,
  FileText,
  ExternalLink,
  EyeOff,
  KeyRound,
  Mail,
  LogOut,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  UploadCloud,
  UserRound
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  activateResume,
  bulkCreateCompanyWatches,
  checkCompanyWatches,
  clearJobState,
  createCompanyWatch,
  createProfile,
  createResume,
  deleteCompanyWatch,
  deleteProfile,
  discoverProfileJobs,
  listCompanies,
  listCompanyWatches,
  listJobStates,
  listProfiles,
  listPublicNiches,
  listRecommendations,
  listResumes,
  listResumeSkillSuggestions,
  listResumeTargetSuggestions,
  login,
  loginWithGoogle,
  listNotifications,
  logout,
  markNotificationRead,
  refreshAuth,
  register,
  setJobState,
  updateJobApplication,
  updateProfile,
  type AuthResult,
  type ApplicationStage,
  type CareerProfile,
  type CatalogCompany,
  type CompanyWatch,
  type CreateCompanyWatchInput,
  type CreateProfileInput,
  type DiscoverySummary,
  type FavoriteCompanySummary,
  type Job,
  type JobState,
  type JobStateRecord,
  type NicheSummary,
  type ProfileTargetSuggestion,
  type Recommendation,
  type Resume,
  type SkillSuggestion,
  type WatchCheckSummary
  , type UserNotification
} from "./api.js";
import { NichePicker } from "./NichePicker.js";

const tabs = ["ALL", "FAVORITES", "SAVED", "APPLIED", "HIDDEN"] as const;
const tabLabels: Record<(typeof tabs)[number], string> = {
  ALL: "All matches",
  FAVORITES: "My companies",
  SAVED: "Saved",
  APPLIED: "Applied",
  HIDDEN: "Hidden"
};
const workspaceViews = ["JOBS", "COMPANIES", "PROFILE", "RESUME"] as const;
const profileDomains = [
  "SOFTWARE",
  "DIGITAL_HARDWARE",
  "EMBEDDED",
  "DATA_ML",
  "RESEARCH",
  "MECHANICAL",
  "CIVIL",
  "ELECTRICAL",
  "PRODUCT",
  "DESIGN",
  "MARKETING",
  "SALES",
  "FINANCE",
  "HUMAN_RESOURCES",
  "OPERATIONS",
  "CUSTOMER_SUPPORT",
  "GENERAL"
] as const;
const workModes = ["ONSITE", "HYBRID", "REMOTE"] as const;
const employmentTypes = ["FULL_TIME", "INTERNSHIP", "CONTRACT", "PART_TIME"] as const;
const seniorityFilters = ["FRESHER", "ENTRY_LEVEL", "MID_LEVEL", "SENIOR"] as const;
const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
const csrfStorageKey = "roleradar.csrfToken";
const applicationStages = ["APPLIED", "INTERVIEWING", "OFFER", "REJECTED", "WITHDRAWN"] as const;

type RecommendationTab = (typeof tabs)[number];
type WorkspaceView = (typeof workspaceViews)[number];
type DisplayItem =
  | { kind: "recommendation"; recommendation: Recommendation }
  | { kind: "state"; stateRecord: JobStateRecord };
type ProfileFormState = {
  name: string;
  domain: string;
  experienceMonths: string;
  graduationYear: string;
  preferredRoles: string;
  preferredLocations: string;
  preferredWorkModes: string[];
  preferredNiches: string[];
  citizenshipCountry: string;
  includeInternationalRoles: boolean;
  skills: string;
  seeksEmploymentTypes: string[];
};
type JobFilters = {
  q: string;
  domain: string;
  location: string;
  seniority: string;
  workMode: string;
  companyType: string;
};
type CompanyWatchFormState = {
  companyName: string;
  careersUrl: string;
  roles: string;
  applyToAllProfiles: boolean;
};
type AuthMode = "SIGN_IN" | "REGISTER";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(input: { client_id: string; callback: (response: { credential?: string }) => void }): void;
          renderButton(parent: HTMLElement, options: { theme: string; size: string; width?: number }): void;
        };
      };
    };
  }
}

const emptyProfileForm: ProfileFormState = {
  name: "",
  domain: "SOFTWARE",
  experienceMonths: "0",
  graduationYear: "",
  preferredRoles: "",
  preferredLocations: "",
  // Excluding on-site by default would silently hide most hardware and lab jobs.
  preferredWorkModes: ["ONSITE", "HYBRID", "REMOTE"],
  preferredNiches: [],
  citizenshipCountry: "India",
  includeInternationalRoles: false,
  skills: "",
  seeksEmploymentTypes: ["FULL_TIME"]
};
const emptyCompanyWatchForm: CompanyWatchFormState = {
  companyName: "",
  careersUrl: "",
  roles: "",
  applyToAllProfiles: false
};
const emptyJobFilters: JobFilters = { q: "", domain: "", location: "", seniority: "", workMode: "", companyType: "" };

export function App(): JSX.Element {
  const [authMode, setAuthMode] = useState<AuthMode>("SIGN_IN");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [auth, setAuth] = useState<AuthResult | null>(null);
  const [profiles, setProfiles] = useState<CareerProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(50);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [totalMatches, setTotalMatches] = useState<number | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const recommendationRequestRef = useRef(0);
  const selectedProfileRef = useRef<string | null>(null);
  const feedCacheRef = useRef(new Map<string, { recommendations: Recommendation[]; stateRecords: JobStateRecord[]; nextOffset: number | null; total: number | null; companies: FavoriteCompanySummary[] }>());
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [companyWatches, setCompanyWatches] = useState<CompanyWatch[]>([]);
  const [companyWatchForm, setCompanyWatchForm] = useState<CompanyWatchFormState>(emptyCompanyWatchForm);
  const [selectedCompanyCsv, setSelectedCompanyCsv] = useState<File | null>(null);
  const [lastWatchCheckSummary, setLastWatchCheckSummary] = useState<WatchCheckSummary | null>(null);
  const [lastDiscoverySummary, setLastDiscoverySummary] = useState<DiscoverySummary | null>(null);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [selectedResumeFile, setSelectedResumeFile] = useState<File | null>(null);
  const [skillSuggestions, setSkillSuggestions] = useState<SkillSuggestion[]>([]);
  const [targetSuggestions, setTargetSuggestions] = useState<ProfileTargetSuggestion>({ roles: [], domains: [] });
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [stateRecords, setStateRecords] = useState<JobStateRecord[]>([]);
  const [activeTab, setActiveTab] = useState<RecommendationTab>("ALL");
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>("JOBS");
  const [profileForm, setProfileForm] = useState<ProfileFormState>(emptyProfileForm);
  const [isCreatingProfile, setIsCreatingProfile] = useState(false);
  const [jobFilters, setJobFilters] = useState<JobFilters>(emptyJobFilters);
  const [showCombined, setShowCombined] = useState(false);
  const [favoriteCompanies, setFavoriteCompanies] = useState<FavoriteCompanySummary[]>([]);
  const [nicheOptions, setNicheOptions] = useState<NicheSummary[]>([]);
  const [catalog, setCatalog] = useState<CatalogCompany[]>([]);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [applicationDrafts, setApplicationDrafts] = useState<Record<string, { applicationStage: ApplicationStage; applicationNotes: string }>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [isScanningJobs, setIsScanningJobs] = useState(false);
  const [isRestoringAuth, setIsRestoringAuth] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const googleButtonRef = useRef<HTMLDivElement | null>(null);

  selectedProfileRef.current = selectedProfileId;
  const selectedProfile = useMemo(
    () => profiles.find((profile) => profile.id === selectedProfileId) ?? null,
    [profiles, selectedProfileId]
  );
  const activeResume = useMemo(() => resumes.find((resume) => resume.isActive) ?? null, [resumes]);

  async function acceptAuthResult(result: AuthResult): Promise<void> {
    const [nextProfiles, nextNotifications] = await Promise.all([
      listProfiles(result.accessToken),
      listNotifications(result.accessToken)
    ]);
    localStorage.setItem(csrfStorageKey, result.csrfToken);
    setAuth(result);
    setProfiles(nextProfiles);
    setNotifications(nextNotifications);
    setSelectedProfileId(nextProfiles[0]?.id ?? null);
    setWorkspaceView(nextProfiles.length === 0 ? "PROFILE" : "JOBS");
  }

  async function handleLogin(event?: React.FormEvent<HTMLFormElement>): Promise<void> {
    event?.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      const result = await login(email, password);
      await acceptAuthResult(result);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Login failed");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleRegister(event?: React.FormEvent<HTMLFormElement>): Promise<void> {
    event?.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      const result = await register(email, password, name);
      await acceptAuthResult(result);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Registration failed");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleGoogleCredential(idToken: string): Promise<void> {
    setIsLoading(true);
    setError(null);

    try {
      const result = await loginWithGoogle(idToken);
      await acceptAuthResult(result);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Google sign-in failed");
    } finally {
      setIsLoading(false);
    }
  }

  function handleAuthModeChange(nextMode: AuthMode): void {
    setAuthMode(nextMode);
    setError(null);
  }

  useEffect(() => {
    const storedCsrfToken = localStorage.getItem(csrfStorageKey);
    if (storedCsrfToken === null) {
      setIsRestoringAuth(false);
      return;
    }
    const csrfToken = storedCsrfToken;

    async function restoreAuth(): Promise<void> {
      try {
        await acceptAuthResult(await refreshAuth(csrfToken));
      } catch {
        localStorage.removeItem(csrfStorageKey);
      } finally {
        setIsRestoringAuth(false);
      }
    }

    void restoreAuth();
  }, []);

  function handleLogout(): void {
    const csrfToken = auth?.csrfToken ?? localStorage.getItem(csrfStorageKey);
    if (csrfToken !== null) {
      void logout(csrfToken).catch(() => undefined);
    }
    localStorage.removeItem(csrfStorageKey);
    setAuth(null);
    feedCacheRef.current.clear();
    setProfiles([]);
    setSelectedProfileId(null);
    setRecommendations([]);
    setStateRecords([]);
    setResumes([]);
    setCompanyWatches([]);
    setLastWatchCheckSummary(null);
    setNotifications([]);
    setSkillSuggestions([]);
    setTargetSuggestions({ roles: [], domains: [] });
    setWorkspaceView("JOBS");
    setIsCreatingProfile(false);
    setApplicationDrafts({});
  }

  function startCreatingProfile(): void {
    setProfileForm(emptyProfileForm);
    setIsCreatingProfile(true);
    setWorkspaceView("PROFILE");
    setError(null);
  }

  async function refreshRecommendations(profileId: string): Promise<void> {
    if (auth === null) return;

    // Only the most recent request may write state; otherwise a slow response
    // for the previously selected profile overwrites the one now on screen.
    const requestId = recommendationRequestRef.current + 1;
    recommendationRequestRef.current = requestId;
    const tab = activeTab;
    const scope = showCombined ? null : profileId;
    const cacheKey = `${scope ?? "combined"}:${tab}:${JSON.stringify(jobFilters)}`;
    const cached = feedCacheRef.current.get(cacheKey);

    if (cached === undefined) {
      setRecommendations([]);
      setStateRecords([]);
      setIsLoading(true);
    } else {
      setRecommendations(cached.recommendations);
      setStateRecords(cached.stateRecords);
      setNextOffset(cached.nextOffset);
      setTotalMatches(cached.total);
      setFavoriteCompanies(cached.companies);
    }
    setError(null);

    try {
      let next: {
        recommendations: Recommendation[];
        stateRecords: JobStateRecord[];
        nextOffset: number | null;
        total: number | null;
        companies: FavoriteCompanySummary[];
      };
      if (tab === "ALL" || tab === "FAVORITES") {
        const result = await listRecommendations(auth.accessToken, scope, 0, 100, jobFilters, tab === "FAVORITES");
        next = {
          recommendations: result.data,
          stateRecords: [],
          nextOffset: result.page.nextOffset,
          total: result.page.total,
          companies: result.companies ?? []
        };
      } else {
        const sources = scope === null ? profiles.map((profile) => profile.id) : [scope];
        const records = await Promise.all(
          sources.map(async (id) => (await listJobStates(auth.accessToken, id, tab)).map((record) => ({ ...record, profileId: id })))
        );
        const byJob = new Map(records.flat().map((record) => [record.job.id, record]));
        next = { recommendations: [], stateRecords: [...byJob.values()], nextOffset: null, total: null, companies: [] };
      }
      feedCacheRef.current.set(cacheKey, next);
      if (recommendationRequestRef.current !== requestId) return;
      setRecommendations(next.recommendations);
      setStateRecords(next.stateRecords);
      setNextOffset(next.nextOffset);
      setTotalMatches(next.total);
      setFavoriteCompanies(next.companies);
    } catch (caughtError) {
      if (recommendationRequestRef.current !== requestId) return;
      setError(caughtError instanceof Error ? caughtError.message : "Could not load recommendations");
    } finally {
      if (recommendationRequestRef.current === requestId) setIsLoading(false);
    }
  }

  async function handleLoadMoreFromServer(): Promise<void> {
    if (auth === null || selectedProfileId === null || nextOffset === null || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const result = await listRecommendations(
        auth.accessToken,
        showCombined ? null : selectedProfileId,
        nextOffset,
        100,
        jobFilters,
        activeTab === "FAVORITES"
      );
      setRecommendations((current) => [...current, ...result.data]);
      setNextOffset(result.page.nextOffset);
      setTotalMatches(result.page.total);
      setVisibleLimit((current) => current + result.data.length);
      feedCacheRef.current.clear();
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not load more jobs");
    } finally {
      setIsLoadingMore(false);
    }
  }

  async function handleMarkNotificationRead(notificationId: string): Promise<void> {
    if (auth === null) return;
    try {
      const notification = await markNotificationRead(auth.accessToken, notificationId);
      setNotifications((current) => current.map((item) => (item.id === notification.id ? notification : item)));
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not update notification");
    }
  }

  async function refreshResumes(profileId: string): Promise<void> {
    if (auth === null) return;

    try {
      const nextResumes = await listResumes(auth.accessToken, profileId);
      if (selectedProfileRef.current !== profileId) return;
      const nextActiveResume = nextResumes.find((resume) => resume.isActive) ?? null;
      setResumes(nextResumes);
      if (nextActiveResume?.extractionStatus === "COMPLETED") {
        const [nextSkillSuggestions, nextTargetSuggestions] = await Promise.all([
          listResumeSkillSuggestions(auth.accessToken, profileId, nextActiveResume.id),
          listResumeTargetSuggestions(auth.accessToken, profileId, nextActiveResume.id)
        ]);
        setSkillSuggestions(nextSkillSuggestions);
        setTargetSuggestions(nextTargetSuggestions);
      } else {
        setSkillSuggestions([]);
        setTargetSuggestions({ roles: [], domains: [] });
      }
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not load resumes");
    }
  }

  async function refreshCompanyWatches(profileId: string): Promise<void> {
    if (auth === null) return;

    try {
      const nextWatches = await listCompanyWatches(auth.accessToken, profileId);
      if (selectedProfileRef.current === profileId) setCompanyWatches(nextWatches);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not load company watches");
    }
  }

  async function applySuggestedSkills(): Promise<void> {
    if (auth === null || selectedProfileId === null || selectedProfile === null) return;

    setIsLoading(true);
    setError(null);

    try {
      const mergedSkills = mergeStrings(selectedProfile.skills, skillSuggestions.map((suggestion) => suggestion.skill));
      const updatedProfile = await updateProfile(auth.accessToken, selectedProfileId, { skills: mergedSkills });
      setProfiles((currentProfiles) =>
        currentProfiles.map((profile) => (profile.id === updatedProfile.id ? updatedProfile : profile))
      );
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not apply skills");
    } finally {
      setIsLoading(false);
    }
  }

  async function applySuggestedTargets(): Promise<void> {
    if (auth === null || selectedProfileId === null || selectedProfile === null) return;

    setIsLoading(true);
    setError(null);

    try {
      const mergedRoles = mergeStrings(
        selectedProfile.preferredRoles,
        targetSuggestions.roles.map((suggestion) => suggestion.role)
      );
      const topDomain = targetSuggestions.domains[0];
      const secondDomain = targetSuggestions.domains[1];
      const preferredDomain =
        topDomain !== undefined && (secondDomain === undefined || topDomain.score > secondDomain.score)
          ? topDomain.domain
          : selectedProfile.domain;
      const updatedProfile = await updateProfile(auth.accessToken, selectedProfileId, {
        preferredRoles: mergedRoles,
        domain: preferredDomain
      });
      setProfiles((currentProfiles) =>
        currentProfiles.map((profile) => (profile.id === updatedProfile.id ? updatedProfile : profile))
      );
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not apply target roles");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleProfileSave(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setError(null);

    try {
      const updateInput: Parameters<typeof updateProfile>[2] = {
        ...(profileForm.name.trim().length === 0 ? {} : { name: profileForm.name.trim() }),
        domain: profileForm.domain,
        experienceMonths: parseRequiredNumber(profileForm.experienceMonths, "Experience"),
        preferredRoles: splitCsv(profileForm.preferredRoles),
        preferredLocations: splitCsv(profileForm.preferredLocations),
        preferredWorkModes: profileForm.preferredWorkModes,
        preferredNiches: profileForm.preferredNiches,
        citizenshipCountry: profileForm.citizenshipCountry,
        includeInternationalRoles: profileForm.includeInternationalRoles,
        skills: splitCsv(profileForm.skills),
        seeksEmploymentTypes: profileForm.seeksEmploymentTypes
      };
      const graduationYear = parseOptionalNumber(profileForm.graduationYear, "Graduation year");
      if (graduationYear !== undefined) {
        updateInput.graduationYear = graduationYear;
      }

      const updatedProfile = await updateProfile(auth.accessToken, selectedProfileId, updateInput);
      setProfiles((currentProfiles) =>
        currentProfiles.map((profile) => (profile.id === updatedProfile.id ? updatedProfile : profile))
      );
      await refreshRecommendations(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not save profile");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleDeleteProfile(): Promise<void> {
    if (auth === null || selectedProfileId === null) return;
    setIsLoading(true);
    setError(null);
    try {
      await deleteProfile(auth.accessToken, selectedProfileId);
      const remaining = profiles.filter((profile) => profile.id !== selectedProfileId);
      feedCacheRef.current.clear();
      setProfiles(remaining);
      setSelectedProfileId(remaining[0]?.id ?? null);
      if (remaining.length < 2) setShowCombined(false);
      if (remaining.length === 0) {
        setRecommendations([]);
        setStateRecords([]);
        setCompanyWatches([]);
        setResumes([]);
        setProfileForm(emptyProfileForm);
      }
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not delete profile");
    } finally {
      setIsConfirmingDelete(false);
      setIsLoading(false);
    }
  }

  async function handleCreateProfile(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (auth === null) return;

    setIsLoading(true);
    setError(null);

    try {
      const input = buildProfileInput(profileForm, profileForm.name.trim() || profileForm.preferredRoles.split(",")[0]?.trim() || "My Role");
      const profile = await createProfile(auth.accessToken, input);
      setProfiles((currentProfiles) => [...currentProfiles, profile]);
      setSelectedProfileId(profile.id);
      setIsCreatingProfile(false);
      setShowCombined(false);
      setWorkspaceView("JOBS");
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not create profile");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleCreateCompanyWatch(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setError(null);

    try {
      const isKnown = findCatalogCompany(catalog, companyWatchForm.companyName) !== undefined;
      await createCompanyWatch(auth.accessToken, selectedProfileId, {
        companyName: companyWatchForm.companyName,
        ...(isKnown || companyWatchForm.careersUrl.trim().length === 0 ? {} : { careersUrl: companyWatchForm.careersUrl.trim() }),
        roles: splitCsv(companyWatchForm.roles),
        applyToAllProfiles: companyWatchForm.applyToAllProfiles,
        checkCadenceDays: 1
      });
      setCompanyWatchForm(emptyCompanyWatchForm);
      feedCacheRef.current.clear();
      await refreshCompanyWatches(selectedProfileId);
      // A page we have never read is checked right away, so the user learns now whether it can be tracked.
      if (!isKnown) {
        setLastWatchCheckSummary(await checkCompanyWatches(auth.accessToken, selectedProfileId));
        await refreshCompanyWatches(selectedProfileId);
      } else {
        setLastWatchCheckSummary(null);
      }
      await refreshRecommendations(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not add company");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleImportCompanyCsv(): Promise<void> {
    if (auth === null || selectedProfileId === null || selectedCompanyCsv === null) return;

    setIsLoading(true);
    setError(null);

    try {
      const csvText = await selectedCompanyCsv.text();
      const watches = parseCompanyWatchCsv(csvText);
      await bulkCreateCompanyWatches(auth.accessToken, selectedProfileId, watches);
      setSelectedCompanyCsv(null);
      setLastWatchCheckSummary(null);
      await refreshCompanyWatches(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not import CSV");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleDeleteCompanyWatch(watchId: string): Promise<void> {
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setError(null);

    try {
      await deleteCompanyWatch(auth.accessToken, selectedProfileId, watchId);
      feedCacheRef.current.clear();
      setLastWatchCheckSummary(null);
      await refreshCompanyWatches(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not remove company");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleCheckCompanyWatches(): Promise<void> {
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setError(null);

    try {
      const summary = await checkCompanyWatches(auth.accessToken, selectedProfileId);
      setLastWatchCheckSummary(summary);
      await refreshCompanyWatches(selectedProfileId);
      await refreshRecommendations(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not fetch real jobs");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleDiscoverProfileJobs(): Promise<void> {
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setIsScanningJobs(true);
    setError(null);

    try {
      const summary = await discoverProfileJobs(auth.accessToken, selectedProfileId);
      setLastDiscoverySummary(summary);
      await refreshRecommendations(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not discover matching jobs");
    } finally {
      setIsScanningJobs(false);
      setIsLoading(false);
    }
  }

  async function handleCreateResume(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setError(null);

    try {
      if (selectedResumeFile === null) {
        throw new Error("Choose a resume PDF first");
      }

      await createResume(auth.accessToken, selectedProfileId, selectedResumeFile);
      setSelectedResumeFile(null);
      await refreshResumes(selectedProfileId);
    } catch (caughtError) {
      const message = caughtError instanceof Error ? caughtError.message : "Could not create resume";
      setError(
        message === "Resume storage is not configured"
          ? "Resume storage is not configured. Add SUPABASE_URL, SUPABASE_SECRET_KEY, and SUPABASE_RESUME_BUCKET in apps/api/.env, then restart the API."
          : message
      );
    } finally {
      setIsLoading(false);
    }
  }

  async function handleActivateResume(resumeId: string): Promise<void> {
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setError(null);

    try {
      await activateResume(auth.accessToken, selectedProfileId, resumeId);
      await refreshResumes(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not activate resume");
    } finally {
      setIsLoading(false);
    }
  }

  async function updateJobState(jobId: string, profileIds: string[], state: Exclude<JobState, "VIEWED">): Promise<void> {
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setError(null);

    try {
      // Hiding applies to every profile that matched; saving and applying are tracked once.
      const targets = state === "HIDDEN" ? profileIds : profileIds.slice(0, 1);
      await Promise.all(targets.map((profileId) => setJobState(auth.accessToken, profileId, jobId, state)));
      feedCacheRef.current.clear();
      await refreshRecommendations(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not update job state");
      setIsLoading(false);
    }
  }

  async function resetJobState(jobId: string, profileIds: string[]): Promise<void> {
    if (auth === null || selectedProfileId === null) return;

    setIsLoading(true);
    setError(null);

    try {
      await Promise.all(profileIds.map((profileId) => clearJobState(auth.accessToken, profileId, jobId).catch(ignoreMissingState)));
      feedCacheRef.current.clear();
      await refreshRecommendations(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not clear job state");
      setIsLoading(false);
    }
  }

  async function saveApplicationTracking(jobId: string, profileId: string): Promise<void> {
    if (auth === null || selectedProfileId === null) return;

    const draft = applicationDrafts[jobId];
    if (draft === undefined) return;

    setIsLoading(true);
    setError(null);

    try {
      await updateJobApplication(auth.accessToken, profileId, jobId, draft);
      await refreshRecommendations(selectedProfileId);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not save application tracking");
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    if (auth === null) return;
    listPublicNiches().then(setNicheOptions).catch(() => undefined);
    listCompanies().then(setCatalog).catch(() => undefined);
  }, [auth]);

  useEffect(() => {
    setIsConfirmingDelete(false);
  }, [selectedProfileId, workspaceView]);

  useEffect(() => {
    setVisibleLimit(50);
  }, [selectedProfileId, activeTab, jobFilters, showCombined]);

  useEffect(() => {
    if (selectedProfileId !== null) {
      void refreshRecommendations(selectedProfileId);
      void refreshResumes(selectedProfileId);
      void refreshCompanyWatches(selectedProfileId);
    }
  }, [selectedProfileId, activeTab, showCombined]);

  // Filters are applied on the server so they cover every match, not only the
  // pages already loaded. Debounced because the location box is free text.
  useEffect(() => {
    if (selectedProfileId === null || (activeTab !== "ALL" && activeTab !== "FAVORITES")) return;
    const timer = window.setTimeout(() => void refreshRecommendations(selectedProfileId), 300);
    return () => window.clearTimeout(timer);
  }, [jobFilters]);

  useEffect(() => {
    if (selectedProfile !== null && !isCreatingProfile) {
      setProfileForm(toProfileFormState(selectedProfile));
      setSelectedResumeFile(null);
      setJobFilters(emptyJobFilters);
    }
  }, [selectedProfile, isCreatingProfile]);

  useEffect(() => {
    const nextDrafts: Record<string, { applicationStage: ApplicationStage; applicationNotes: string }> = {};
    for (const stateRecord of stateRecords) {
      if (stateRecord.state === "APPLIED") {
        nextDrafts[stateRecord.job.id] = {
          applicationStage: stateRecord.applicationStage ?? "APPLIED",
          applicationNotes: stateRecord.applicationNotes ?? ""
        };
      }
    }
    setApplicationDrafts(nextDrafts);
  }, [stateRecords]);

  useEffect(() => {
    if (auth !== null || googleClientId === undefined || googleClientId.trim().length === 0 || googleButtonRef.current === null) {
      return;
    }

    const renderButton = (): void => {
      if (window.google === undefined || googleButtonRef.current === null) return;
      googleButtonRef.current.innerHTML = "";
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: (response) => {
          if (response.credential !== undefined) {
            void handleGoogleCredential(response.credential);
          }
        }
      });
      window.google.accounts.id.renderButton(googleButtonRef.current, {
        theme: "outline",
        size: "large",
        width: 240
      });
    };

    if (window.google !== undefined) {
      renderButton();
      return;
    }

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = renderButton;
    script.onerror = () => {
      setError("Google sign-in could not load. Check your network connection and try again.");
    };
    document.head.append(script);
  }, [auth, isRestoringAuth]);

  const displayItems: DisplayItem[] =
    activeTab === "ALL" || activeTab === "FAVORITES"
      ? recommendations.map((recommendation) => ({ kind: "recommendation", recommendation }))
      : stateRecords.map((stateRecord) => ({ kind: "state", stateRecord }));
  const filteredDisplayItems = displayItems.filter(
    (item) =>
      matchesJobFilters(getDisplayJob(item), jobFilters) &&
      // The server already searched the match lists; saved lists are searched here.
      (item.kind === "recommendation" || matchesSearchWords(getDisplayJob(item), jobFilters.q))
  );
  const visibleEligibleCount = filteredDisplayItems.filter(
    (item) => item.kind === "recommendation" && item.recommendation.eligibility === "ELIGIBLE"
  ).length;
  const savedCount =
    activeTab === "SAVED"
      ? stateRecords.length
      : recommendations.filter((recommendation) => recommendation.state === "SAVED").length;
  // Company, profile and resume pages always edit one profile.
  const isCombinedView = showCombined && workspaceView === "JOBS";
  const nicheLabel = new Map(nicheOptions.map((option) => [option.niche, option.label]));
  const knownCompany = findCatalogCompany(catalog, companyWatchForm.companyName);
  const showCreateProfilePanel = profiles.length === 0 || isCreatingProfile;

  if (isRestoringAuth) {
    return (
      <main className="auth-page">
        <nav className="auth-nav" aria-label="RoleRadar">
          <div className="brand-lockup">
            <div className="brand-mark">
              <Radar size={22} aria-hidden="true" />
            </div>
            <strong>RoleRadar</strong>
          </div>
          <span>Career intelligence for targeted roles</span>
        </nav>
        <section className="empty-state auth-loading">
          <RefreshCw size={28} aria-hidden="true" />
          <h3>Restoring your workspace</h3>
          <p>Checking your saved session.</p>
        </section>
      </main>
    );
  }

  if (auth === null) {
    return (
      <main className="auth-page">
        <nav className="auth-nav" aria-label="RoleRadar">
          <div className="brand-lockup">
            <div className="brand-mark">
              <Radar size={22} aria-hidden="true" />
            </div>
            <strong>RoleRadar</strong>
          </div>
          <span>
            <a href="/boards">Browse jobs by niche</a>
          </span>
        </nav>

        <section className="auth-hero">
          <div className="auth-copy">
            <p className="eyebrow">Private job radar</p>
            <h1>Find roles that actually fit your profile.</h1>
            <p>
              RoleRadar keeps your search focused on experience, location, resume signals, and the company portals you
              care about.
            </p>
            <p>
              <a className="primary-button" href="/boards" style={{ display: "inline-block", textDecoration: "none" }}>
                Browse remote, web3, climate &amp; AI jobs — no account needed
              </a>
            </p>
          </div>

          <section className="auth-panel" aria-label="Account access">
            <div className="auth-panel-header">
              <p className="eyebrow">Account access</p>
              <h2>{authMode === "SIGN_IN" ? "Log in to RoleRadar" : "Sign up for RoleRadar"}</h2>
              <p>
                {authMode === "SIGN_IN"
                  ? "Use your existing account to continue your job search."
                  : "Create an account to save profiles, resumes, watched companies, and applications."}
              </p>
            </div>
            <div className="auth-switch" aria-label="Authentication mode">
              <button
                className={authMode === "SIGN_IN" ? "active" : ""}
                onClick={() => handleAuthModeChange("SIGN_IN")}
                type="button"
              >
                Log in
              </button>
              <button
                className={authMode === "REGISTER" ? "active" : ""}
                onClick={() => handleAuthModeChange("REGISTER")}
                type="button"
              >
                Sign up
              </button>
            </div>

            {googleClientId !== undefined && googleClientId.trim().length > 0 ? (
              <div className="google-auth-row">
                <div className="google-button" ref={googleButtonRef} />
              </div>
            ) : (
              <button className="secondary-button full-button" disabled type="button">
                Google sign-in not configured
              </button>
            )}

            <div className="auth-divider">or use email</div>

            <form
              className="auth-form"
              onSubmit={(event) => (authMode === "SIGN_IN" ? void handleLogin(event) : void handleRegister(event))}
            >
              {authMode === "REGISTER" && (
                <label>
                  Name
                  <div className="input-with-icon">
                    <UserRound size={17} aria-hidden="true" />
                    <input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
                  </div>
                </label>
              )}
              <label>
                Email
                <div className="input-with-icon">
                  <Mail size={17} aria-hidden="true" />
                  <input autoComplete="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
                </div>
              </label>
              <label>
                Password
                <div className="input-with-icon">
                  <KeyRound size={17} aria-hidden="true" />
                  <input
                    autoComplete={authMode === "SIGN_IN" ? "current-password" : "new-password"}
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </div>
              </label>
              <button className="primary-button full-button" type="submit" disabled={isLoading}>
                <KeyRound size={16} aria-hidden="true" />
                {isLoading ? "Working" : authMode === "SIGN_IN" ? "Log in with email" : "Create account"}
              </button>
            </form>

            <p className="auth-helper">
              {authMode === "SIGN_IN" ? "New to RoleRadar?" : "Already have an account?"}{" "}
              <button
                onClick={() => handleAuthModeChange(authMode === "SIGN_IN" ? "REGISTER" : "SIGN_IN")}
                type="button"
              >
                {authMode === "SIGN_IN" ? "Sign up" : "Log in"}
              </button>
            </p>
            {error !== null && <div className="error-banner compact">{error}</div>}
          </section>

          <ul className="auth-proof-list" aria-label="RoleRadar capabilities">
            <li>
              <CheckCircle2 size={18} aria-hidden="true" />
              Match roles by experience level, location, domain, and skills.
            </li>
            <li>
              <CheckCircle2 size={18} aria-hidden="true" />
              Watch company career pages without checking each one manually.
            </li>
            <li>
              <CheckCircle2 size={18} aria-hidden="true" />
              Keep separate profiles and resumes for different target roles.
            </li>
          </ul>
        </section>
      </main>
    );
  }

  return (
    <main className="product-shell">
      <header className="product-nav">
        <div className="brand-lockup">
          <div className="brand-mark">
            <Radar size={22} aria-hidden="true" />
          </div>
          <strong>RoleRadar</strong>
        </div>
        <nav className="workspace-tabs" aria-label="Workspace sections">
          {workspaceViews.map((view) => (
            <button
              className={workspaceView === view ? "workspace-tab active" : "workspace-tab"}
              key={view}
              onClick={() => setWorkspaceView(view)}
              type="button"
            >
              {formatDomain(view)}
            </button>
          ))}
        </nav>
        <a className="secondary-button" href="/boards" style={{ textDecoration: "none" }}>
          Niche boards
        </a>
        <div className="account-menu">
          <div className="account-avatar">
            <UserRound size={17} aria-hidden="true" />
          </div>
          <div>
            <strong>{auth.user.name ?? "RoleRadar User"}</strong>
            <span>{auth.user.email}</span>
          </div>
          <button className="icon-button" onClick={handleLogout} title="Log out" type="button">
            <LogOut size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      <section className="content">
        <header className="topbar">
          <div>
            <p className="eyebrow">Recommendations</p>
            <h2>{isCombinedView ? "All profiles" : (selectedProfile?.name ?? "Create your first profile")}</h2>
            {selectedProfile !== null && !isCombinedView && (
              <p className="topbar-subtitle">
                {formatDomain(selectedProfile.domain)} · {selectedProfile.experienceMonths} months experience
              </p>
            )}
          </div>
          {workspaceView === "JOBS" && (
            <div className="topbar-actions">
              <button
                className="icon-button"
                disabled={selectedProfileId === null || isLoading}
                onClick={() => selectedProfileId !== null && void refreshRecommendations(selectedProfileId)}
                title="Reload jobs"
                type="button"
              >
                <RefreshCw size={18} aria-hidden="true" />
              </button>
              <button
                className="primary-button scan-jobs-button"
                disabled={selectedProfileId === null || isLoading}
                onClick={() => void handleDiscoverProfileJobs()}
                type="button"
              >
                <Radar size={16} aria-hidden="true" />
                {isScanningJobs ? "Checking for new jobs..." : "Check for new jobs"}
              </button>
            </div>
          )}
        </header>

        {showCreateProfilePanel && (
          <section className="onboarding-panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{profiles.length === 0 ? "First profile" : "New role profile"}</p>
                <h3>{profiles.length === 0 ? "Create your role radar" : "Add another target role"}</h3>
                <p className="section-copy">
                  Define the role, location, and experience rules first. After this, follow your
                  favourite companies and upload a resume for this specific profile.
                </p>
              </div>
              {profiles.length > 0 && (
                <button
                  className="secondary-button"
                  onClick={() => {
                    setIsCreatingProfile(false);
                    if (selectedProfile !== null) {
                      setProfileForm(toProfileFormState(selectedProfile));
                    }
                  }}
                  type="button"
                >
                  Cancel
                </button>
              )}
            </div>
            <form onSubmit={(event) => void handleCreateProfile(event)}>
              <div className="form-grid">
                <label>
                  Target roles
                  <input
                    required
                    placeholder="RTL Design Engineer, Verification Engineer"
                    value={profileForm.preferredRoles}
                    onChange={(event) => setProfileForm((current) => ({ ...current, preferredRoles: event.target.value }))}
                  />
                </label>
                <label>
                  Profile name
                  <input
                    placeholder="Optional; defaults to the first role"
                    value={profileForm.name}
                    onChange={(event) => setProfileForm((current) => ({ ...current, name: event.target.value }))}
                  />
                </label>
                <label>
                  Domain
                  <select
                    value={profileForm.domain}
                    onChange={(event) => setProfileForm((current) => ({ ...current, domain: event.target.value }))}
                  >
                    {profileDomains.map((domain) => (
                      <option key={domain} value={domain}>
                        {formatDomain(domain)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Experience months
                  <input
                    min="0"
                    type="number"
                    value={profileForm.experienceMonths}
                    onChange={(event) =>
                      setProfileForm((current) => ({ ...current, experienceMonths: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Locations
                  <input
                    placeholder="Bengaluru, Remote"
                    value={profileForm.preferredLocations}
                    onChange={(event) =>
                      setProfileForm((current) => ({ ...current, preferredLocations: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Skills
                  <input
                    placeholder="TypeScript, Node.js, PostgreSQL"
                    value={profileForm.skills}
                    onChange={(event) => setProfileForm((current) => ({ ...current, skills: event.target.value }))}
                  />
                </label>
                <label>
                  Graduation year
                  <input
                    min="1950"
                    max="2100"
                    type="number"
                    value={profileForm.graduationYear}
                    onChange={(event) => setProfileForm((current) => ({ ...current, graduationYear: event.target.value }))}
                  />
                </label>
                <label>
                  Citizenship / work country
                  <input
                    placeholder="India"
                    value={profileForm.citizenshipCountry}
                    onChange={(event) => setProfileForm((current) => ({ ...current, citizenshipCountry: event.target.value }))}
                  />
                </label>
              </div>
              <NichePicker
                options={nicheOptions}
                selected={profileForm.preferredNiches}
                onToggle={(niche) =>
                  setProfileForm((current) => ({ ...current, preferredNiches: toggleString(current.preferredNiches, niche) }))
                }
              />
              <div className="toggle-group" aria-label="Preferred work modes for new profile">
                {workModes.map((mode) => (
                  <label key={mode}>
                    <input
                      checked={profileForm.preferredWorkModes.includes(mode)}
                      onChange={() =>
                        setProfileForm((current) => ({
                          ...current,
                          preferredWorkModes: toggleString(current.preferredWorkModes, mode)
                        }))
                      }
                      type="checkbox"
                    />
                    <span>{formatDomain(mode)}</span>
                  </label>
                ))}
              </div>
              <div className="toggle-group" aria-label="Employment types for new profile">
                {employmentTypes.map((type) => (
                  <label key={type}>
                    <input
                      checked={profileForm.seeksEmploymentTypes.includes(type)}
                      onChange={() =>
                        setProfileForm((current) => ({
                          ...current,
                          seeksEmploymentTypes: toggleString(current.seeksEmploymentTypes, type)
                        }))
                      }
                      type="checkbox"
                    />
                    <span>{formatDomain(type)}</span>
                  </label>
                ))}
              </div>
              <div className="toggle-group" aria-label="International roles for new profile">
                <label>
                  <input
                    checked={profileForm.includeInternationalRoles}
                    onChange={() =>
                      setProfileForm((current) => ({ ...current, includeInternationalRoles: !current.includeInternationalRoles }))
                    }
                    type="checkbox"
                  />
                  <span>Include international roles</span>
                </label>
              </div>
              <div className="onboarding-actions">
                <button className="primary-button" disabled={isLoading} type="submit">
                  <Plus size={15} aria-hidden="true" />
                  {profiles.length === 0 ? "Create profile" : "Add profile"}
                </button>
              </div>
            </form>
          </section>
        )}

        <section className="profile-strip" aria-label="Career profiles">
          <div className="profile-chips">
            {profiles.length > 1 && (
              <button
                className={isCombinedView ? "profile-button active" : "profile-button"}
                onClick={() => {
                  setShowCombined(true);
                  setWorkspaceView("JOBS");
                }}
                type="button"
              >
                <span>All profiles</span>
                <small>One combined list</small>
              </button>
            )}
            {profiles.map((profile) => (
              <button
                className={profile.id === selectedProfileId && !isCombinedView ? "profile-button active" : "profile-button"}
                key={profile.id}
                onClick={() => {
                  setShowCombined(false);
                  setSelectedProfileId(profile.id);
                }}
                type="button"
              >
                <span>{profile.name}</span>
                <small>{formatDomain(profile.domain)}</small>
              </button>
            ))}
            {profiles.length > 0 && (
              <button className="profile-add-button" onClick={startCreatingProfile} type="button">
                <Plus size={16} aria-hidden="true" />
                Add role profile
              </button>
            )}
          </div>
          <section className="metric-strip" aria-label="Profile status">
            <div>
              <span>Visible jobs</span>
              <strong>{totalMatches ?? filteredDisplayItems.length}</strong>
            </div>
            <div>
              <span>Confirmed eligible</span>
              <strong>{visibleEligibleCount}</strong>
            </div>
            <div>
              <span>Saved</span>
              <strong>{savedCount}</strong>
            </div>
            <div>
              <span>Companies</span>
              <strong>{companyWatches.length}</strong>
            </div>
          </section>
        </section>

        {selectedProfile !== null && workspaceView === "PROFILE" && !isCreatingProfile && (
          <section className="profile-summary">
            <div>
              <span>Roles</span>
              <strong>{selectedProfile.preferredRoles.slice(0, 3).join(", ") || "Not set"}</strong>
            </div>
            <div>
              <span>Locations</span>
              <strong>{selectedProfile.preferredLocations.slice(0, 3).join(", ") || "Not set"}</strong>
            </div>
            <div>
              <span>Skills</span>
              <strong>{selectedProfile.skills.slice(0, 4).join(", ") || "Not set"}</strong>
            </div>
          </section>
        )}

        {selectedProfile !== null && workspaceView === "JOBS" && (
          <section className="notification-panel" aria-label="New job alerts">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Alerts</p>
                <h3>New matches</h3>
              </div>
              <Bell size={18} aria-hidden="true" />
            </div>
            {notifications.filter((notification) => (isCombinedView || notification.profileId === selectedProfile.id) && notification.readAt === undefined).length === 0 ? (
              <p className="section-copy">No unread matching-job alerts.</p>
            ) : (
              <div className="notification-list">
                {notifications
                  .filter((notification) => (isCombinedView || notification.profileId === selectedProfile.id) && notification.readAt === undefined)
                  .slice(0, 3)
                  .map((notification) => (
                    <div className="notification-item" key={notification.id}>
                      <span>{notification.message}</span>
                      <button
                        className="secondary-button compact-button"
                        onClick={() => void handleMarkNotificationRead(notification.id)}
                        type="button"
                      >
                        Mark read
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </section>
        )}

        {selectedProfile !== null && workspaceView === "PROFILE" && !isCreatingProfile && (
          <section className="profile-editor">
            <form onSubmit={(event) => void handleProfileSave(event)}>
              <div className="section-heading">
                <div>
                  <p className="eyebrow">Profile</p>
                  <h3>Matching inputs</h3>
                </div>
                <button className="primary-button compact-button" disabled={isLoading} type="submit">
                  <Save size={15} aria-hidden="true" />
                  Save
                </button>
              </div>

              <div className="form-grid">
                <label>
                  Profile name
                  <input
                    value={profileForm.name}
                    onChange={(event) => setProfileForm((current) => ({ ...current, name: event.target.value }))}
                  />
                </label>
                <label>
                  Domain
                  <select
                    value={profileForm.domain}
                    onChange={(event) => setProfileForm((current) => ({ ...current, domain: event.target.value }))}
                  >
                    {profileDomains.map((domain) => (
                      <option key={domain} value={domain}>
                        {formatDomain(domain)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Experience months
                  <input
                    min="0"
                    type="number"
                    value={profileForm.experienceMonths}
                    onChange={(event) =>
                      setProfileForm((current) => ({ ...current, experienceMonths: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Graduation year
                  <input
                    min="1950"
                    max="2100"
                    type="number"
                    value={profileForm.graduationYear}
                    onChange={(event) => setProfileForm((current) => ({ ...current, graduationYear: event.target.value }))}
                  />
                </label>
                <label>
                  Roles
                  <input
                    value={profileForm.preferredRoles}
                    onChange={(event) => setProfileForm((current) => ({ ...current, preferredRoles: event.target.value }))}
                  />
                </label>
                <label>
                  Locations
                  <input
                    value={profileForm.preferredLocations}
                    onChange={(event) =>
                      setProfileForm((current) => ({ ...current, preferredLocations: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Skills
                  <input
                    value={profileForm.skills}
                    onChange={(event) => setProfileForm((current) => ({ ...current, skills: event.target.value }))}
                  />
                </label>
                <label>
                  Citizenship / work country
                  <input
                    value={profileForm.citizenshipCountry}
                    onChange={(event) => setProfileForm((current) => ({ ...current, citizenshipCountry: event.target.value }))}
                  />
                </label>
              </div>

              <NichePicker
                options={nicheOptions}
                selected={profileForm.preferredNiches}
                onToggle={(niche) =>
                  setProfileForm((current) => ({ ...current, preferredNiches: toggleString(current.preferredNiches, niche) }))
                }
              />
              <div className="toggle-group" aria-label="Preferred work modes">
                {workModes.map((mode) => (
                  <label key={mode}>
                    <input
                      checked={profileForm.preferredWorkModes.includes(mode)}
                      onChange={() =>
                        setProfileForm((current) => ({
                          ...current,
                          preferredWorkModes: toggleString(current.preferredWorkModes, mode)
                        }))
                      }
                      type="checkbox"
                    />
                    <span>{formatDomain(mode)}</span>
                  </label>
                ))}
              </div>

              <div className="toggle-group" aria-label="Employment types">
                {employmentTypes.map((type) => (
                  <label key={type}>
                    <input
                      checked={profileForm.seeksEmploymentTypes.includes(type)}
                      onChange={() =>
                        setProfileForm((current) => ({
                          ...current,
                          seeksEmploymentTypes: toggleString(current.seeksEmploymentTypes, type)
                        }))
                      }
                      type="checkbox"
                    />
                    <span>{formatDomain(type)}</span>
                  </label>
                ))}
              </div>
              <div className="toggle-group" aria-label="International roles">
                <label>
                  <input
                    checked={profileForm.includeInternationalRoles}
                    onChange={() =>
                      setProfileForm((current) => ({ ...current, includeInternationalRoles: !current.includeInternationalRoles }))
                    }
                    type="checkbox"
                  />
                  <span>Include international roles</span>
                </label>
              </div>
            </form>
            <div className="danger-row">
              {isConfirmingDelete ? (
                <>
                  <span>
                    Delete “{selectedProfile.name}”? Its saved jobs, applications, followed companies and resumes are removed for good.
                  </span>
                  <button className="danger-button" disabled={isLoading} onClick={() => void handleDeleteProfile()} type="button">
                    <Trash2 size={15} aria-hidden="true" />
                    Delete permanently
                  </button>
                  <button className="secondary-button" onClick={() => setIsConfirmingDelete(false)} type="button">
                    Keep profile
                  </button>
                </>
              ) : (
                <button className="secondary-button" onClick={() => setIsConfirmingDelete(true)} type="button">
                  <Trash2 size={15} aria-hidden="true" />
                  Delete this profile
                </button>
              )}
            </div>
          </section>
        )}

        {selectedProfile !== null && workspaceView === "RESUME" && (
          <section className="resume-panel">
            <div className="resume-card-main">
              <div className="resume-current">
                <div className="company-icon">
                  <FileText size={18} aria-hidden="true" />
                </div>
                <div>
                  <span>Current resume for {selectedProfile.name}</span>
                  <strong>{activeResume?.originalFilename ?? "No resume uploaded"}</strong>
                  {activeResume !== null ? (
                    <small>
                      {formatFileSize(activeResume.sizeBytes)} · {formatDomain(activeResume.extractionStatus)} · Uploaded{" "}
                      {formatDate(activeResume.createdAt)}
                    </small>
                  ) : (
                    <small>Upload a PDF to make this profile resume-aware.</small>
                  )}
                </div>
              </div>
              <p className="resume-help">
                Uploading a new PDF replaces the current resume for this profile only. Other profiles keep their own
                resumes.
              </p>
            </div>
            <form className="resume-form" onSubmit={(event) => void handleCreateResume(event)}>
              <label className="file-picker">
                <input
                  accept="application/pdf,.pdf"
                  aria-label="Choose resume PDF"
                  onChange={(event) => setSelectedResumeFile(event.target.files?.[0] ?? null)}
                  type="file"
                />
                <span>{selectedResumeFile?.name ?? "Choose PDF"}</span>
              </label>
              <button className={activeResume === null ? "primary-button" : "secondary-button"} disabled={isLoading} type="submit">
                <UploadCloud size={15} aria-hidden="true" />
                {activeResume === null ? "Upload resume" : "Replace resume"}
              </button>
            </form>
            {activeResume === null && (
              <div className="source-guidance">
                <strong>Upload a resume to improve this profile.</strong>
                <span>RoleRadar will extract skills and suggest profile updates without storing the PDF locally.</span>
              </div>
            )}
            {resumes.length > 0 && (
              <div className="resume-history">
                <div className="resume-history-heading">
                  <span>Resume history</span>
                  <strong>{resumes.length}</strong>
                </div>
                {resumes.map((resume) => (
                  <div className={resume.isActive ? "resume-history-item active" : "resume-history-item"} key={resume.id}>
                    <div>
                      <strong>{resume.originalFilename}</strong>
                      <span>
                        {formatFileSize(resume.sizeBytes)} · {formatDomain(resume.extractionStatus)} ·{" "}
                        {formatDate(resume.createdAt)}
                      </span>
                    </div>
                    {resume.isActive ? (
                      <span className="active-pill">Current</span>
                    ) : (
                      <button
                        className="secondary-button compact-button"
                        disabled={isLoading}
                        onClick={() => void handleActivateResume(resume.id)}
                        type="button"
                      >
                        Use this
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {skillSuggestions.length > 0 && (
              <div className="suggestion-row">
                <div className="reason-list">
                  {skillSuggestions.slice(0, 8).map((suggestion) => (
                    <span key={suggestion.skill}>{suggestion.skill}</span>
                  ))}
                </div>
                <button className="secondary-button" disabled={isLoading} onClick={() => void applySuggestedSkills()} type="button">
                  Apply skills
                </button>
              </div>
            )}
            {targetSuggestions.roles.length > 0 && (
              <div className="suggestion-row">
                <div className="reason-list role-suggestions">
                  {targetSuggestions.roles.slice(0, 5).map((suggestion) => (
                    <span key={suggestion.role}>{suggestion.role}</span>
                  ))}
                  {targetSuggestions.domains[0] !== undefined && (
                    <span>{formatDomain(targetSuggestions.domains[0].domain)}</span>
                  )}
                </div>
                <button className="secondary-button" disabled={isLoading} onClick={() => void applySuggestedTargets()} type="button">
                  Apply roles
                </button>
              </div>
            )}
          </section>
        )}

        {selectedProfile !== null && workspaceView === "COMPANIES" && (
          <section className="watch-panel">
            {lastDiscoverySummary !== null && (
              <div className="check-summary discovery-summary" role="status">
                <div>
                  <CheckCircle2 size={17} aria-hidden="true" />
                  <span>
                    Checked {lastDiscoverySummary.checked} source{lastDiscoverySummary.checked === 1 ? "" : "s"}.
                    {" "}
                    {lastDiscoverySummary.created} new and {lastDiscoverySummary.updated} updated match
                    {lastDiscoverySummary.created + lastDiscoverySummary.updated === 1 ? "" : "s"}.
                    {" "}
                    {lastDiscoverySummary.checked === 0 ? "Every source was already checked recently." : ""}
                    {" "}
                    {lastDiscoverySummary.globallyCreated} new posting
                    {lastDiscoverySummary.globallyCreated === 1 ? "" : "s"} added globally; {lastDiscoverySummary.skippedIneligible} did not match this profile.
                    {lastDiscoverySummary.failed === 0 ? "" : ` ${lastDiscoverySummary.failed} failed.`}
                  </span>
                </div>
                <div className="source-result-list">
                  {lastDiscoverySummary.sources.map((source) => (
                    <span className={source.failed ? "source-result source-result-failed" : "source-result"} key={source.sourceId}>
                      {source.companyName}: {source.stored} matched · {source.normalized}/{source.fetched} ingested
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="section-heading">
              <div>
                <p className="eyebrow">Favourite companies</p>
                <h3>Companies you follow for {selectedProfile.name}</h3>
                <p className="section-copy">
                  Matching jobs at these companies appear under Jobs, “My companies”, and you are alerted to new ones.
                </p>
              </div>
              <div className="section-actions">
                <span className="count-pill">{companyWatches.length}</span>
                <button
                  className="primary-button"
                  disabled={isLoading || companyWatches.length === 0}
                  onClick={() => void handleCheckCompanyWatches()}
                  type="button"
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  Check now
                </button>
              </div>
            </div>

            <form className="watch-form" onSubmit={(event) => void handleCreateCompanyWatch(event)}>
              <label>
                Company
                <input
                  list="company-catalog"
                  placeholder="Start typing: NVIDIA, Texas Instruments, Razorpay"
                  required
                  value={companyWatchForm.companyName}
                  onChange={(event) => setCompanyWatchForm((current) => ({ ...current, companyName: event.target.value }))}
                />
                <datalist id="company-catalog">
                  {catalog.map((company) => (
                    <option key={company.companyName} value={company.companyName} />
                  ))}
                </datalist>
              </label>
              <label>
                Roles there (optional)
                <input
                  placeholder={selectedProfile.preferredRoles.join(", ") || "Any role in this profile"}
                  value={companyWatchForm.roles}
                  onChange={(event) => setCompanyWatchForm((current) => ({ ...current, roles: event.target.value }))}
                />
              </label>
              {companyWatchForm.companyName.trim().length > 1 && knownCompany === undefined && (
                <label className="wide">
                  Careers page link: we don’t scan this company yet
                  <input
                    placeholder="https://company.com/careers"
                    required
                    value={companyWatchForm.careersUrl}
                    onChange={(event) => setCompanyWatchForm((current) => ({ ...current, careersUrl: event.target.value }))}
                  />
                </label>
              )}
              {profiles.length > 1 && (
                <label className="inline-check wide">
                  <input
                    checked={companyWatchForm.applyToAllProfiles}
                    onChange={() =>
                      setCompanyWatchForm((current) => ({ ...current, applyToAllProfiles: !current.applyToAllProfiles }))
                    }
                    type="checkbox"
                  />
                  <span>Follow on all my profiles</span>
                </label>
              )}
              <button className="primary-button" disabled={isLoading} type="submit">
                <Plus size={15} aria-hidden="true" />
                Follow
              </button>
            </form>

            <div className="csv-import-row">
              <label className="file-picker">
                <input
                  accept=".csv,text/csv"
                  aria-label="Choose company CSV"
                  onChange={(event) => setSelectedCompanyCsv(event.target.files?.[0] ?? null)}
                  type="file"
                />
                <span>{selectedCompanyCsv?.name ?? "Choose CSV"}</span>
              </label>
              <button
                className="secondary-button"
                disabled={isLoading || selectedCompanyCsv === null}
                onClick={() => void handleImportCompanyCsv()}
                type="button"
              >
                <UploadCloud size={15} aria-hidden="true" />
                Import CSV
              </button>
            </div>

            {lastWatchCheckSummary !== null && (
              <div className="check-summary" role="status">
                <CheckCircle2 size={17} aria-hidden="true" />
                <span>
                  Checked {lastWatchCheckSummary.checked} portal{lastWatchCheckSummary.checked === 1 ? "" : "s"}.
                  {" "}
                  {lastWatchCheckSummary.created} new and {lastWatchCheckSummary.updated} updated job
                  {lastWatchCheckSummary.created + lastWatchCheckSummary.updated === 1 ? "" : "s"}.
                  {lastWatchCheckSummary.failed === 0 ? "" : ` ${lastWatchCheckSummary.failed} failed.`}
                </span>
              </div>
            )}

            {companyWatches.length === 0 ? (
              <div className="inline-empty">
                <Building2 size={18} aria-hidden="true" />
                <span>You don’t follow any companies on this profile yet.</span>
              </div>
            ) : (
              <div className="watch-list">
                {companyWatches.map((watch) => (
                  <div className="watch-item" key={watch.id}>
                    <div>
                      <strong>{watch.companyName}</strong>
                      <a href={watch.careersUrl} rel="noreferrer" target="_blank">
                        Careers page
                      </a>
                      <small>
                        <Clock3 size={12} aria-hidden="true" />
                        Roles: {(watch.roles ?? []).length > 0 ? (watch.roles ?? []).join(", ") : "same as this profile"}
                        {findCatalogCompany(catalog, watch.companyName) !== undefined && watch.lastError === undefined
                          ? " · Scanned automatically"
                          : watch.lastSuccessAt === undefined
                          ? watch.lastError === undefined
                            ? " · First check pending"
                            : ""
                          : ` · Checked ${formatDate(watch.lastSuccessAt)}`}
                      </small>
                      {watch.lastError !== undefined && <small className="watch-error">{watch.lastError}</small>}
                    </div>
                    <button
                      className="icon-button"
                      disabled={isLoading}
                      onClick={() => void handleDeleteCompanyWatch(watch.id)}
                      title={`Stop following ${watch.companyName}`}
                      type="button"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {workspaceView === "JOBS" && (
          <>
            <section className="tabs" aria-label="Recommendation views">
              {tabs.map((tab) => (
                <button
                  className={activeTab === tab ? "tab-button active" : "tab-button"}
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  type="button"
                >
                  {tabLabels[tab]}
                </button>
              ))}
            </section>

            <section className="filter-bar" aria-label="Job filters">
              <div className="filter-title">
                <SlidersHorizontal size={16} aria-hidden="true" />
                <span>{totalMatches ?? filteredDisplayItems.length} jobs</span>
              </div>
              <label>
                Search
                <input
                  placeholder="Title or company"
                  value={jobFilters.q}
                  onChange={(event) => setJobFilters((current) => ({ ...current, q: event.target.value }))}
                />
              </label>
              <label>
                Location
                <input
                  value={jobFilters.location}
                  onChange={(event) => setJobFilters((current) => ({ ...current, location: event.target.value }))}
                />
              </label>
              <label>
                Domain
                <select
                  value={jobFilters.domain}
                  onChange={(event) => setJobFilters((current) => ({ ...current, domain: event.target.value }))}
                >
                  <option value="">Any</option>
                  {profileDomains.map((domain) => (
                    <option key={domain} value={domain}>
                      {formatDomain(domain)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Work mode
                <select
                  value={jobFilters.workMode}
                  onChange={(event) => setJobFilters((current) => ({ ...current, workMode: event.target.value }))}
                >
                  <option value="">Any</option>
                  {workModes.map((mode) => (
                    <option key={mode} value={mode}>
                      {formatDomain(mode)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Company type
                <select
                  value={jobFilters.companyType}
                  onChange={(event) => setJobFilters((current) => ({ ...current, companyType: event.target.value }))}
                >
                  <option value="">Any</option>
                  <option value="STARTUP">Funded startups</option>
                  <option value="ESTABLISHED">Established companies</option>
                </select>
              </label>
              <label>
                Seniority
                <select
                  value={jobFilters.seniority}
                  onChange={(event) => setJobFilters((current) => ({ ...current, seniority: event.target.value }))}
                >
                  <option value="">Any</option>
                  {seniorityFilters.map((seniority) => (
                    <option key={seniority} value={seniority}>
                      {formatDomain(seniority)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="secondary-button"
                onClick={() => setJobFilters(emptyJobFilters)}
                type="button"
              >
                Clear
              </button>
            </section>
          </>
        )}

        {error !== null && <div className="error-banner">{error}</div>}

        {workspaceView === "JOBS" ? (
          <section className="recommendation-list">
            {activeTab === "FAVORITES" && favoriteCompanies.length > 0 && (
              <ul className="favorite-summary" aria-label="Jobs at companies you follow">
                {favoriteCompanies.map((company) => (
                  <li key={company.companyName}>
                    <strong>{company.companyName}</strong>
                    <span>
                      {company.matchingJobs} for you · {company.openJobs} open in total
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {isLoading && <div className="loading-row">Updating matches...</div>}
            {filteredDisplayItems.length === 0 && !isLoading && (
              <section className="empty-state compact-empty">
                <Search size={28} aria-hidden="true" />
                <h3>
                  {activeTab === "FAVORITES" && favoriteCompanies.length === 0
                    ? "You don’t follow any companies yet."
                    : activeTab === "FAVORITES"
                      ? "Nothing at your companies fits this profile right now."
                      : "No jobs match right now."}
                </h3>
                <p>
                  {activeTab === "FAVORITES" && favoriteCompanies.length === 0
                    ? "Add your favourites and we’ll watch their careers pages for you."
                    : "We only show jobs that fit your role, experience and location. You’ll be alerted when one appears. You can also clear a filter, or add roles or locations to the profile."}
                </p>
                {activeTab === "FAVORITES" && (
                  <button className="primary-button" onClick={() => setWorkspaceView("COMPANIES")} type="button">
                    Choose companies
                  </button>
                )}
              </section>
            )}
            {filteredDisplayItems.slice(0, visibleLimit).map((item) => {
              const recommendation = item.kind === "recommendation" ? item.recommendation : null;
              const job = item.kind === "recommendation" ? item.recommendation.job : item.stateRecord.job;
              const state = item.kind === "recommendation" ? item.recommendation.state : item.stateRecord.state;
              const matchedProfiles = recommendation?.matchedProfiles ?? [];
              const ownerId = item.kind === "state" ? (item.stateRecord.profileId ?? selectedProfileId) : selectedProfileId;
              const profileIds =
                matchedProfiles.length > 0 ? matchedProfiles.map((profile) => profile.id) : ownerId === null ? [] : [ownerId];
              const posted = formatPostedDate(job);

              return (
              <article className="job-card" key={`${activeTab}-${job.id}`}>
                <div className="job-card-main">
                  <div className="company-icon">
                    <BriefcaseBusiness size={18} aria-hidden="true" />
                  </div>
                  <div>
                    <div className="job-heading">
                      <h3>{job.title}</h3>
                      {recommendation !== null && <span className="score-badge">{recommendation.score}</span>}
                    </div>
                    <p>
                      {job.companyName} · {job.locations.join(", ") || "Location unknown"} · {formatDomainList(job.domains)}
                    </p>
                  </div>
                </div>

                <div className="job-meta">
                  {recommendation?.isFavoriteCompany === true && <span className="favorite-chip">★ Followed</span>}
                  {posted !== undefined && <span>{posted}</span>}
                  {job.companyStage === "STARTUP" && <span>Startup</span>}
                  <span className={job.minimumExperienceMonths === undefined ? "" : "experience-required"}>
                    {formatExperienceRequirement(job)}
                  </span>
                  {job.seniority !== "UNKNOWN" && <span>{formatDomain(job.seniority)}</span>}
                  {job.workMode !== "UNKNOWN" && <span>{formatDomain(job.workMode)}</span>}
                  {(job.niches ?? []).filter((niche) => niche !== "REMOTE").map((niche) => (
                    <span key={niche}>{nicheLabel.get(niche) ?? formatDomain(niche)}</span>
                  ))}
                  {recommendation !== null && <span>{formatDomain(recommendation.eligibility)}</span>}
                  {state !== undefined && <span>{formatDomain(state)}</span>}
                </div>

                {job.description.trim().length > 0 && <p className="job-description">{truncateJobDescription(job.description)}</p>}

                {recommendation !== null && (
                  <div className="reason-list">
                    {matchedProfiles.map((profile) => (
                      <span className="profile-chip" key={profile.id}>
                        For {profile.name}
                      </span>
                    ))}
                    {recommendation.reasons.slice(0, 3).map((reason) => (
                      <span key={reason}>{formatRecommendationReason(reason)}</span>
                    ))}
                  </div>
                )}

                {item.kind === "state" && item.stateRecord.state === "APPLIED" && (
                  <div className="application-tracker">
                    <div className="application-tracker-fields">
                      <label>
                        Stage
                        <select
                          value={applicationDrafts[job.id]?.applicationStage ?? item.stateRecord.applicationStage ?? "APPLIED"}
                          onChange={(event) =>
                            setApplicationDrafts((currentDrafts) => ({
                              ...currentDrafts,
                              [job.id]: {
                                applicationStage: event.target.value as ApplicationStage,
                                applicationNotes: currentDrafts[job.id]?.applicationNotes ?? item.stateRecord.applicationNotes ?? ""
                              }
                            }))
                          }
                        >
                          {applicationStages.map((stage) => (
                            <option key={stage} value={stage}>
                              {formatDomain(stage)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Notes
                        <input
                          placeholder="Recruiter follow-up, referral, interview date..."
                          value={applicationDrafts[job.id]?.applicationNotes ?? item.stateRecord.applicationNotes ?? ""}
                          onChange={(event) =>
                            setApplicationDrafts((currentDrafts) => ({
                              ...currentDrafts,
                              [job.id]: {
                                applicationStage: currentDrafts[job.id]?.applicationStage ?? item.stateRecord.applicationStage ?? "APPLIED",
                                applicationNotes: event.target.value
                              }
                            }))
                          }
                        />
                      </label>
                    </div>
                    <div className="application-tracker-actions">
                      <span>{item.stateRecord.appliedAt === undefined ? "Applied date not set" : `Applied ${formatDate(item.stateRecord.appliedAt)}`}</span>
                      <button
                        className="secondary-button compact-button"
                        disabled={isLoading}
                        onClick={() => void saveApplicationTracking(job.id, profileIds[0] ?? selectedProfileId ?? "")}
                        type="button"
                      >
                        Save tracking
                      </button>
                    </div>
                  </div>
                )}

                <div className="job-actions">
                  <button
                    className="secondary-button"
                    disabled={isLoading}
                    onClick={() => void updateJobState(job.id, profileIds, "SAVED")}
                    type="button"
                  >
                    <Bookmark size={15} aria-hidden="true" />
                    Save
                  </button>
                  <button
                    className="secondary-button"
                    disabled={isLoading}
                    onClick={() => void updateJobState(job.id, profileIds, "APPLIED")}
                    type="button"
                  >
                    <CheckCircle2 size={15} aria-hidden="true" />
                    Applied
                  </button>
                  <button
                    className="secondary-button"
                    disabled={isLoading}
                    onClick={() => void updateJobState(job.id, profileIds, "HIDDEN")}
                    type="button"
                  >
                    <EyeOff size={15} aria-hidden="true" />
                    Hide
                  </button>
                  {state !== undefined && (
                    <button
                      className="secondary-button"
                      disabled={isLoading}
                      onClick={() => void resetJobState(job.id, profileIds)}
                      type="button"
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                      Clear
                    </button>
                  )}
                  <a className="open-link" href={job.applyUrl} rel="noreferrer" target="_blank">
                    Open listing
                    <ExternalLink size={15} aria-hidden="true" />
                  </a>
                </div>
              </article>
              );
            })}
            {filteredDisplayItems.length > visibleLimit && (
              <button
                className="secondary-button"
                onClick={() => setVisibleLimit((current) => current + 50)}
                type="button"
              >
                Show more ({filteredDisplayItems.length - visibleLimit} remaining)
              </button>
            )}
            {filteredDisplayItems.length <= visibleLimit && nextOffset !== null && (
              <button
                className="secondary-button"
                disabled={isLoadingMore}
                onClick={() => void handleLoadMoreFromServer()}
                type="button"
              >
                {isLoadingMore ? "Loading..." : `Load more matches${totalMatches === null ? "" : ` (${totalMatches - recommendations.length} more)`}`}
              </button>
            )}
          </section>
        ) : null}
      </section>
    </main>
  );
}

function formatDomain(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
}

function formatPostedDate(job: Job): string | undefined {
  const value = job.publishedAt ?? job.discoveredAt;
  if (value === undefined) return undefined;
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
  if (!Number.isFinite(days)) return undefined;
  const age = days <= 0 ? "today" : days === 1 ? "yesterday" : days < 30 ? `${days} days ago` : "30+ days ago";
  // Without a posting date, say when we found it rather than imply the job is new.
  return `${job.publishedAt === undefined ? "Found" : "Posted"} ${age}`;
}

function findCatalogCompany(catalog: CatalogCompany[], name: string): CatalogCompany | undefined {
  const wanted = name.trim().toLowerCase();
  return catalog.find((company) => company.companyName.toLowerCase() === wanted);
}

/** Clearing across several profiles: a profile without a saved state is fine. */
function ignoreMissingState(error: unknown): void {
  if (!(error instanceof Error) || !/not found/i.test(error.message)) throw error;
}

function formatExperienceRequirement(job: Job): string {
  const min = job.minimumExperienceMonths;
  if (min === undefined) return "Experience not stated";
  const years = (months: number): string => {
    const value = months / 12;
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  };
  if (min === 0 && job.maximumExperienceMonths === undefined) return "Freshers welcome";
  if (job.maximumExperienceMonths !== undefined) return `${years(min)}–${years(job.maximumExperienceMonths)} yrs experience`;
  return `${years(min)}+ yrs experience`;
}

function formatDomainList(values: string[]): string {
  return values.map(formatDomain).join(", ");
}

function formatRecommendationReason(reason: string): string {
  return reason.replace(/\b[A-Z]+(?:_[A-Z]+)+\b/g, (value) => formatDomain(value));
}

function formatFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }

  if (sizeBytes < 1024 * 1024) {
    return `${Math.round(sizeBytes / 1024)} KB`;
  }

  return `${(sizeBytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium"
  }).format(new Date(value));
}

function truncateJobDescription(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length <= 280 ? normalized : `${normalized.slice(0, 277).trimEnd()}...`;
}

function getDisplayJob(item: DisplayItem): Job {
  return item.kind === "recommendation" ? item.recommendation.job : item.stateRecord.job;
}

function matchesSearchWords(job: Job, query: string): boolean {
  const text = ` ${job.title} ${job.companyName} ${job.locations.join(" ")}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

function matchesJobFilters(job: Job, filters: JobFilters): boolean {
  const locationFilter = filters.location.trim().toLowerCase();
  const matchesLocation =
    locationFilter.length === 0 ||
    job.locations.some((location) => location.toLowerCase().includes(locationFilter)) ||
    (job.workMode === "REMOTE" && "remote".includes(locationFilter));

  return (
    matchesLocation &&
    (filters.domain.length === 0 || job.domains.includes(filters.domain)) &&
    (filters.seniority.length === 0 || job.seniority === filters.seniority) &&
    (filters.workMode.length === 0 || job.workMode === filters.workMode) &&
    (filters.companyType.length === 0 ||
      (filters.companyType === "STARTUP" ? job.companyStage === "STARTUP" : job.companyStage !== "STARTUP"))
  );
}

function toProfileFormState(profile: CareerProfile): ProfileFormState {
  return {
    name: profile.name,
    domain: profile.domain,
    experienceMonths: String(profile.experienceMonths),
    graduationYear: profile.graduationYear === undefined ? "" : String(profile.graduationYear),
    preferredRoles: profile.preferredRoles.join(", "),
    preferredLocations: profile.preferredLocations.join(", "),
    preferredWorkModes: profile.preferredWorkModes,
    preferredNiches: profile.preferredNiches ?? [],
    citizenshipCountry: profile.citizenshipCountry ?? "India",
    includeInternationalRoles: profile.includeInternationalRoles ?? false,
    skills: profile.skills.join(", "),
    seeksEmploymentTypes: profile.seeksEmploymentTypes
  };
}

function buildProfileInput(form: ProfileFormState, fallbackName: string): CreateProfileInput {
  const graduationYear = parseOptionalNumber(form.graduationYear, "Graduation year");
  const input: CreateProfileInput = {
    name: fallbackName,
    domain: form.domain,
    experienceMonths: parseRequiredNumber(form.experienceMonths, "Experience"),
    preferredRoles: splitCsv(form.preferredRoles),
    preferredLocations: splitCsv(form.preferredLocations),
    preferredWorkModes: form.preferredWorkModes.length === 0 ? ["ONSITE", "HYBRID", "REMOTE"] : form.preferredWorkModes,
    preferredNiches: form.preferredNiches,
    citizenshipCountry: form.citizenshipCountry.trim() || "India",
    includeInternationalRoles: form.includeInternationalRoles,
    targetCompanies: [],
    excludedCompanies: [],
    includedKeywords: [],
    excludedKeywords: [],
    skills: splitCsv(form.skills),
    seeksEmploymentTypes: form.seeksEmploymentTypes.length === 0 ? ["FULL_TIME"] : form.seeksEmploymentTypes
  };

  if (graduationYear !== undefined) {
    input.graduationYear = graduationYear;
  }

  return input;
}

function mergeStrings(existingValues: string[], newValues: string[]): string[] {
  const normalizedExistingValues = new Set(existingValues.map((value) => value.toLowerCase()));
  const mergedValues = [...existingValues];

  for (const value of newValues) {
    if (!normalizedExistingValues.has(value.toLowerCase())) {
      mergedValues.push(value);
      normalizedExistingValues.add(value.toLowerCase());
    }
  }

  return mergedValues;
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function toggleString(values: string[], value: string): string[] {
  if (values.includes(value)) {
    return values.filter((item) => item !== value);
  }

  return [...values, value];
}

function parseRequiredNumber(value: string, fieldName: string): number {
  const parsedValue = Number(value);
  if (!Number.isInteger(parsedValue) || parsedValue < 0) {
    throw new Error(`${fieldName} must be a non-negative integer`);
  }

  return parsedValue;
}

function parseOptionalNumber(value: string, fieldName: string): number | undefined {
  if (value.trim().length === 0) {
    return undefined;
  }

  const parsedValue = Number(value);
  if (!Number.isInteger(parsedValue)) {
    throw new Error(`${fieldName} must be an integer`);
  }

  return parsedValue;
}

function parseCompanyWatchCsv(csvText: string): CreateCompanyWatchInput[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    throw new Error("CSV must include a header row and at least one company");
  }

  const headers = rows[0]?.map(normalizeCsvHeader) ?? [];
  const companyIndex = findCsvColumn(headers, ["companyname", "company", "name"]);
  const careersIndex = findCsvColumn(headers, ["careersurl", "careerurl", "careerspage", "careerpage", "jobsurl", "url"]);
  const websiteIndex = findCsvColumn(headers, ["websiteurl", "website", "site"]);
  const cadenceIndex = findCsvColumn(headers, ["checkcadencedays", "cadencedays", "cadence", "days"]);

  if (companyIndex === -1 || careersIndex === -1) {
    throw new Error("CSV must include companyName and careersUrl columns");
  }

  return rows.slice(1).flatMap((row) => {
    const companyName = row[companyIndex]?.trim() ?? "";
    const careersUrl = row[careersIndex]?.trim() ?? "";
    const websiteUrl = websiteIndex === -1 ? "" : row[websiteIndex]?.trim() ?? "";
    const cadenceValue = cadenceIndex === -1 ? "1" : row[cadenceIndex]?.trim() || "1";

    if (companyName.length === 0 && careersUrl.length === 0) {
      return [];
    }

    if (companyName.length === 0 || careersUrl.length === 0) {
      throw new Error("Every imported company needs both companyName and careersUrl");
    }

    return [
      {
        companyName,
        careersUrl,
        ...(websiteUrl.length === 0 ? {} : { websiteUrl }),
        checkCadenceDays: parseRequiredNumber(cadenceValue, "Check cadence")
      }
    ];
  });
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let isQuoted = false;

  for (let index = 0; index < csvText.length; index += 1) {
    const character = csvText[index];
    const nextCharacter = csvText[index + 1];

    if (character === "\"" && isQuoted && nextCharacter === "\"") {
      currentCell += "\"";
      index += 1;
    } else if (character === "\"") {
      isQuoted = !isQuoted;
    } else if (character === "," && !isQuoted) {
      currentRow.push(currentCell);
      currentCell = "";
    } else if ((character === "\n" || character === "\r") && !isQuoted) {
      if (character === "\r" && nextCharacter === "\n") {
        index += 1;
      }
      currentRow.push(currentCell);
      if (currentRow.some((cell) => cell.trim().length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += character;
    }
  }

  currentRow.push(currentCell);
  if (currentRow.some((cell) => cell.trim().length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

function normalizeCsvHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function findCsvColumn(headers: string[], candidates: string[]): number {
  return headers.findIndex((header) => candidates.includes(header));
}
