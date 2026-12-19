import { useCallback, useEffect, useRef, useState } from 'react';
import { registerPlugin } from '@capacitor/core';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  isRunningInsideAndroidApk,
  isRunningInsideWindowsExe,
} from '../native/zktecoBridge';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
} from '../firebase';
import type {
  DayOfWeekName,
  DayOverrideMode,
  EmployeeProfile,
  ManualAdjustment,
  OfficialHoliday,
  PayrollPolicy,
  RawPunch,
  TMSStoreState,
} from '../types';

export type CloudSyncStatus = 'signed-out' | 'connecting' | 'synced' | 'syncing' | 'error';

interface GoogleAuthNativePlugin {
  signIn(options: { authUrl: string; redirectUri: string }): Promise<{ idToken: string }>;
}

const GoogleAuthNative = registerPlugin<GoogleAuthNativePlugin>('GoogleAuth');

function createOidcNonce(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildGoogleOidcRequest(): { authUrl: string; redirectUri: string } {
  const clientId = (firebaseConfig.oAuthClientId || '').trim();
  const authDomain = (firebaseConfig.authDomain || '').trim();
  const redirectUri = `https://${authDomain}/__/auth/handler`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce: createOidcNonce(),
    prompt: 'select_account',
  });
  return {
    authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    redirectUri,
  };
}

const VALID_WEEKLY_OFFS: DayOfWeekName[] = [
  'Sunday',
  'None',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const VALID_MODES: DayOverrideMode[] = [
  'NONE',
  'MANUAL_PUNCHES',
  'WFH',
  'PAID_LEAVE',
  'UNPAID_LEAVE',
];

function sanitizeDocId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function sanitizeWorkspacePayload(
  ownerId: string,
  policy: PayrollPolicy,
  selectedMonth: string,
  lastSyncAt: string | null,
  includeCreatedAt: boolean
): Record<string, unknown> {
  const safeMonth = /^\d{4}-\d{2}$/.test(selectedMonth) ? selectedMonth : '2026-12';
  const safeStart = /^\d{2}:\d{2}$/.test((policy.officeStartTime || '').trim())
    ? policy.officeStartTime.trim()
    : '09:00';
  const safeEnd = /^\d{2}:\d{2}$/.test((policy.officeEndTime || '').trim())
    ? policy.officeEndTime.trim()
    : '17:30';
  const payload: Record<string, unknown> = {
    ownerId,
    companyName: (policy.companyName || 'TMS Ultimate Enterprise').trim().slice(0, 120) || 'TMS Ultimate',
    currencySymbol: (policy.currencySymbol || 'PKR').trim().slice(0, 8) || 'PKR',
    breakDeductionEnabled: Boolean(policy.breakDeductionEnabled),
    breakDeductionHours: clampNum(Number(policy.breakDeductionHours), 0, 4),
    breakShiftThresholdHours: clampNum(Number(policy.breakShiftThresholdHours), 0, 24),
    officeStartTime: safeStart,
    officeEndTime: safeEnd,
    strictOfficeWindow: policy.strictOfficeWindow !== false,
    deviceIp: (policy.deviceIp || '192.168.0.194').trim().slice(0, 64) || '192.168.0.194',
    devicePort: Math.round(clampNum(Number(policy.devicePort) || 4370, 1, 65535)),
    selectedMonth: safeMonth,
    updatedAt: serverTimestamp(),
  };
  if (typeof policy.brandPrimaryColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(policy.brandPrimaryColor.trim())) {
    payload.brandPrimaryColor = policy.brandPrimaryColor.trim().toUpperCase();
  }
  if (typeof policy.brandSurfaceColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(policy.brandSurfaceColor.trim())) {
    payload.brandSurfaceColor = policy.brandSurfaceColor.trim().toUpperCase();
  }
  if (lastSyncAt && lastSyncAt.trim()) {
    payload.lastSyncAt = lastSyncAt.trim().slice(0, 40);
  }
  if (includeCreatedAt) {
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

function sanitizeEmployeePayload(ownerId: string, emp: EmployeeProfile): Record<string, unknown> {
  const weeklyOffDay = VALID_WEEKLY_OFFS.includes(emp.weeklyOffDay) ? emp.weeklyOffDay : 'Sunday';
  return {
    ownerId,
    userId: Math.round(clampNum(Number(emp.userId) || 1, 1, 9999999)),
    name: (emp.name || `Employee #${emp.userId}`).trim().slice(0, 100) || `Employee #${emp.userId}`,
    department: (emp.department || '').trim().slice(0, 80),
    designation: (emp.designation || '').trim().slice(0, 80),
    shiftHours: clampNum(Number(emp.shiftHours), 0, 24),
    fixedSalaryCap: clampNum(Number(emp.fixedSalaryCap), 0, 100000000),
    weeklyOffDay,
    bonus: clampNum(Number(emp.bonus), 0, 100000000),
    fine: clampNum(Number(emp.fine), 0, 100000000),
    loan: clampNum(Number(emp.loan), 0, 100000000),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeAdjustmentPayload(
  ownerId: string,
  adj: ManualAdjustment
): Record<string, unknown> | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(adj.date)) return null;
  const mode = VALID_MODES.includes(adj.mode) ? adj.mode : 'NONE';
  const punches = (Array.isArray(adj.punches) ? adj.punches : [])
    .map((p) => String(p).trim().slice(0, 8))
    .filter(Boolean)
    .slice(0, 6);
  return {
    ownerId,
    userId: Math.round(clampNum(Number(adj.userId) || 1, 1, 9999999)),
    date: adj.date,
    mode,
    punches,
    reason: (adj.reason || '').trim().slice(0, 240),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeHolidayPayload(
  ownerId: string,
  holiday: OfficialHoliday
): Record<string, unknown> | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(holiday.date)) return null;
  return {
    ownerId,
    date: holiday.date,
    name: (holiday.name || 'Official Holiday').trim().slice(0, 120) || 'Official Holiday',
    updatedAt: serverTimestamp(),
  };
}

interface GroupedPunchBatch {
  batchId: string;
  month: string;
  userId: number;
  timestamps: string[];
  source: 'zkteco' | 'import' | 'manual';
}

function groupPunchesIntoBatches(punches: RawPunch[]): GroupedPunchBatch[] {
  const map = new Map<string, { month: string; userId: number; set: Set<string>; source: 'zkteco' | 'import' | 'manual' }>();
  for (const p of punches) {
    const ts = (p.timestamp || '').trim().replace(' ', 'T').slice(0, 24);
    const month = ts.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const uid = Math.round(clampNum(Number(p.userId) || 0, 0, 9999999));
    if (uid <= 0) continue;
    const batchId = `${month}_${uid}`;
    let entry = map.get(batchId);
    if (!entry) {
      entry = {
        month,
        userId: uid,
        set: new Set<string>(),
        source: p.source === 'zkteco' || p.source === 'import' || p.source === 'manual' ? p.source : 'zkteco',
      };
      map.set(batchId, entry);
    }
    entry.set.add(ts);
    if (p.source === 'zkteco') {
      entry.source = 'zkteco';
    }
  }

  return Array.from(map.entries()).map(([batchId, v]) => ({
    batchId,
    month: v.month,
    userId: v.userId,
    timestamps: Array.from(v.set).sort().slice(0, 220),
    source: v.source,
  }));
}

export interface UseFirestoreSyncOptions {
  store: TMSStoreState;
  setStore: React.Dispatch<React.SetStateAction<TMSStoreState>>;
  onToast?: (message: string) => void;
}

export interface CloudSyncController {
  user: User | null;
  authReady: boolean;
  status: CloudSyncStatus;
  error: string | null;
  lastCloudSyncAt: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  pushLocalToCloud: (snapshot?: TMSStoreState) => Promise<void>;
  syncPolicy: (policy: PayrollPolicy, selectedMonth: string, lastSyncAt: string | null) => Promise<void>;
  syncEmployee: (profile: EmployeeProfile, previousUserId?: number) => Promise<void>;
  deleteEmployeeDoc: (userId: number) => Promise<void>;
  syncAdjustment: (key: string, adj: ManualAdjustment | null) => Promise<void>;
  syncHoliday: (holiday: OfficialHoliday) => Promise<void>;
  deleteHolidayDoc: (id: string) => Promise<void>;
  syncPunches: (punches: RawPunch[], lastSyncAt?: string | null) => Promise<void>;
}

export function useFirestoreSync({
  store,
  setStore,
  onToast,
}: UseFirestoreSyncOptions): CloudSyncController {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [status, setStatus] = useState<CloudSyncStatus>('signed-out');
  const [error, setError] = useState<string | null>(null);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);

  const storeRef = useRef(store);
  storeRef.current = store;

  const userRef = useRef<User | null>(null);
  userRef.current = user;

  const workspaceReadyRef = useRef(false);
  workspaceReadyRef.current = workspaceReady;

  const captureError = useCallback((err: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      const msg = wrapped instanceof Error ? wrapped.message : String(wrapped);
      let friendly = 'Cloud sync failed. Check your connection and try again.';
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed.error) {
          friendly = parsed.error.includes('permission')
            ? 'Cloud permission denied. Ensure your Google account email is verified.'
            : parsed.error;
        }
      } catch {
        friendly = msg;
      }
      setStatus('error');
      setError(friendly);
    }
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setWorkspaceReady(false);
        setStatus('signed-out');
        setError(null);
      }
    });
    return () => unsub();
  }, []);

  const uploadAllBatches = useCallback(
    async (uid: string, snapshot: TMSStoreState) => {
      const ops: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];

      for (const emp of snapshot.employees) {
        const empId = `emp_${emp.userId}`;
        ops.push({
          ref: doc(db, 'workspaces', uid, 'employees', empId),
          data: sanitizeEmployeePayload(uid, emp),
        });
      }

      for (const [key, adj] of Object.entries(snapshot.adjustments)) {
        const payload = sanitizeAdjustmentPayload(uid, adj);
        if (!payload) continue;
        ops.push({
          ref: doc(db, 'workspaces', uid, 'adjustments', sanitizeDocId(key, 'adj')),
          data: payload,
        });
      }

      for (const hol of snapshot.holidays) {
        const payload = sanitizeHolidayPayload(uid, hol);
        if (!payload) continue;
        ops.push({
          ref: doc(db, 'workspaces', uid, 'holidays', sanitizeDocId(hol.id, 'hol')),
          data: payload,
        });
      }

      const batches = groupPunchesIntoBatches(snapshot.punches);
      for (const b of batches) {
        ops.push({
          ref: doc(db, 'workspaces', uid, 'punchBatches', b.batchId),
          data: {
            ownerId: uid,
            month: b.month,
            userId: b.userId,
            timestamps: b.timestamps,
            source: b.source,
            updatedAt: serverTimestamp(),
          },
        });
      }

      const CHUNK = 350;
      for (let i = 0; i < ops.length; i += CHUNK) {
        const chunk = ops.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.set(item.ref, item.data);
        }
        await batch.commit();
      }
    },
    []
  );

  // Ensure root workspace exists on sign-in (explicit check, never inside onSnapshot)
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;

    const bootstrapWorkspace = async () => {
      const uid = user.uid;
      const wsPath = `workspaces/${uid}`;
      setStatus('connecting');
      setError(null);
      try {
        const wsRef = doc(db, 'workspaces', uid);
        const snap = await getDoc(wsRef);
        if (cancelled) return;

        if (!snap.exists()) {
          const current = storeRef.current;
          await setDoc(
            wsRef,
            sanitizeWorkspacePayload(
              uid,
              current.policy,
              current.selectedMonth,
              current.lastSyncAt,
              true
            )
          );
          if (cancelled) return;
          // Initial first-time seed of local device data into the new cloud workspace
          await uploadAllBatches(uid, current);
          if (!cancelled) {
            setLastCloudSyncAt(new Date().toISOString());
            onToast?.('Cloud workspace created — PC & phone are now synced');
          }
        }
        if (!cancelled) {
          setWorkspaceReady(true);
          setStatus('synced');
        }
      } catch (err) {
        if (!cancelled) {
          captureError(err, OperationType.WRITE, wsPath);
        }
      }
    };

    void bootstrapWorkspace();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, uploadAllBatches, captureError, onToast]);

  // Live real-time listeners for Workspace, Employees, Adjustments, Holidays
  useEffect(() => {
    if (!authReady || !user || !workspaceReady) return;
    const uid = user.uid;

    const unsubWorkspace = onSnapshot(
      doc(db, 'workspaces', uid),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        setStore((prev) => ({
          ...prev,
          policy: {
            companyName: typeof d.companyName === 'string' ? d.companyName : prev.policy.companyName,
            currencySymbol:
              typeof d.currencySymbol === 'string' ? d.currencySymbol : prev.policy.currencySymbol,
            breakDeductionEnabled:
              typeof d.breakDeductionEnabled === 'boolean'
                ? d.breakDeductionEnabled
                : prev.policy.breakDeductionEnabled,
            breakDeductionHours:
              typeof d.breakDeductionHours === 'number'
                ? d.breakDeductionHours
                : prev.policy.breakDeductionHours,
            breakShiftThresholdHours:
              typeof d.breakShiftThresholdHours === 'number'
                ? d.breakShiftThresholdHours
                : prev.policy.breakShiftThresholdHours,
            officeStartTime:
              typeof d.officeStartTime === 'string' && /^\d{2}:\d{2}$/.test(d.officeStartTime)
                ? d.officeStartTime
                : prev.policy.officeStartTime,
            officeEndTime:
              typeof d.officeEndTime === 'string' && /^\d{2}:\d{2}$/.test(d.officeEndTime)
                ? d.officeEndTime
                : prev.policy.officeEndTime,
            strictOfficeWindow:
              typeof d.strictOfficeWindow === 'boolean'
                ? d.strictOfficeWindow
                : prev.policy.strictOfficeWindow,
            deviceIp: typeof d.deviceIp === 'string' ? d.deviceIp : prev.policy.deviceIp,
            devicePort: typeof d.devicePort === 'number' ? d.devicePort : prev.policy.devicePort,
            brandPrimaryColor:
              typeof d.brandPrimaryColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(d.brandPrimaryColor)
                ? d.brandPrimaryColor
                : prev.policy.brandPrimaryColor,
            brandSurfaceColor:
              typeof d.brandSurfaceColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(d.brandSurfaceColor)
                ? d.brandSurfaceColor
                : prev.policy.brandSurfaceColor,
            companyLogoDataUrl: prev.policy.companyLogoDataUrl,
            logoExtractedColors: prev.policy.logoExtractedColors,
          },
          lastSyncAt: typeof d.lastSyncAt === 'string' ? d.lastSyncAt : prev.lastSyncAt,
        }));
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      },
      (err) => captureError(err, OperationType.GET, `workspaces/${uid}`)
    );

    const unsubEmployees = onSnapshot(
      query(collection(db, 'workspaces', uid, 'employees'), limit(300)),
      (snap) => {
        if (snap.empty && snap.metadata.fromCache) return;
        const next: EmployeeProfile[] = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          if (typeof d.userId !== 'number') return;
          next.push({
            userId: d.userId,
            name: String(d.name ?? `Employee #${d.userId}`),
            department: String(d.department ?? ''),
            designation: String(d.designation ?? ''),
            shiftHours: Number(d.shiftHours ?? 8),
            fixedSalaryCap: Number(d.fixedSalaryCap ?? 0),
            weeklyOffDay: (VALID_WEEKLY_OFFS.includes(d.weeklyOffDay)
              ? d.weeklyOffDay
              : 'Sunday') as DayOfWeekName,
            bonus: Number(d.bonus ?? 0),
            fine: Number(d.fine ?? 0),
            loan: Number(d.loan ?? 0),
          });
        });
        next.sort((a, b) => a.userId - b.userId);
        setStore((prev) => ({ ...prev, employees: next }));
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      },
      (err) => captureError(err, OperationType.LIST, `workspaces/${uid}/employees`)
    );

    const unsubAdjustments = onSnapshot(
      query(collection(db, 'workspaces', uid, 'adjustments'), limit(1000)),
      (snap) => {
        if (snap.empty && snap.metadata.fromCache) return;
        const next: Record<string, ManualAdjustment> = {};
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          if (typeof d.userId !== 'number' || typeof d.date !== 'string') return;
          const key = `${d.userId}_${d.date}`;
          next[key] = {
            userId: d.userId,
            date: d.date,
            mode: (VALID_MODES.includes(d.mode) ? d.mode : 'NONE') as DayOverrideMode,
            punches: Array.isArray(d.punches) ? d.punches.map(String) : [],
            reason: String(d.reason ?? ''),
            updatedAt: new Date().toISOString(),
          };
        });
        setStore((prev) => ({ ...prev, adjustments: next }));
        setLastCloudSyncAt(new Date().toISOString());
      },
      (err) => captureError(err, OperationType.LIST, `workspaces/${uid}/adjustments`)
    );

    const unsubHolidays = onSnapshot(
      query(collection(db, 'workspaces', uid, 'holidays'), limit(200)),
      (snap) => {
        if (snap.empty && snap.metadata.fromCache) return;
        const next: OfficialHoliday[] = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          if (typeof d.date !== 'string') return;
          next.push({
            id: docSnap.id,
            date: d.date,
            name: String(d.name ?? 'Official Holiday'),
          });
        });
        next.sort((a, b) => a.date.localeCompare(b.date));
        setStore((prev) => ({ ...prev, holidays: next }));
        setLastCloudSyncAt(new Date().toISOString());
      },
      (err) => captureError(err, OperationType.LIST, `workspaces/${uid}/holidays`)
    );

    return () => {
      unsubWorkspace();
      unsubEmployees();
      unsubAdjustments();
      unsubHolidays();
    };
  }, [authReady, user, workspaceReady, setStore, captureError]);

  // Live month-scoped PunchBatch listener (quota-efficient!)
  const activeMonth = store.selectedMonth;
  useEffect(() => {
    if (!authReady || !user || !workspaceReady) return;
    if (!/^\d{4}-\d{2}$/.test(activeMonth)) return;
    const uid = user.uid;

    const unsubPunches = onSnapshot(
      query(
        collection(db, 'workspaces', uid, 'punchBatches'),
        where('month', '==', activeMonth),
        limit(300)
      ),
      (snap) => {
        if (snap.empty && snap.metadata.fromCache) return;
        const monthPunches: RawPunch[] = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          if (typeof d.userId !== 'number' || !Array.isArray(d.timestamps)) return;
          const src: 'zkteco' | 'import' | 'manual' =
            d.source === 'import' || d.source === 'manual' ? d.source : 'zkteco';
          d.timestamps.forEach((ts: unknown, idx: number) => {
            if (typeof ts !== 'string') return;
            monthPunches.push({
              id: `cloud_${docSnap.id}_${idx}`,
              userId: d.userId,
              timestamp: ts,
              source: src,
            });
          });
        });

        setStore((prev) => {
          const otherMonthPunches = prev.punches.filter(
            (p) => !p.timestamp.startsWith(activeMonth)
          );
          return {
            ...prev,
            punches: [...otherMonthPunches, ...monthPunches],
          };
        });
        setLastCloudSyncAt(new Date().toISOString());
      },
      (err) => captureError(err, OperationType.LIST, `workspaces/${uid}/punchBatches`)
    );

    return () => {
      unsubPunches();
    };
  }, [authReady, user, workspaceReady, activeMonth, setStore, captureError]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    setStatus('connecting');
    try {
      if (isRunningInsideWindowsExe() && window.tmsDesktop?.googleSignIn) {
        const { authUrl, redirectUri } = buildGoogleOidcRequest();
        const { idToken } = await window.tmsDesktop.googleSignIn(authUrl, redirectUri);
        await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
      } else if (isRunningInsideAndroidApk()) {
        const { authUrl, redirectUri } = buildGoogleOidcRequest();
        const { idToken } = await GoogleAuthNative.signIn({ authUrl, redirectUri });
        await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
      } else {
        await signInWithPopup(auth, googleProvider);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const rawMsg = err instanceof Error ? err.message : String(err ?? '');
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        rawMsg.includes('POPUP_CLOSED')
      ) {
        setStatus('signed-out');
        return;
      }
      setStatus('error');
      setError(
        rawMsg
          ? rawMsg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
          : 'Google Sign-In failed. Please try again.'
      );
    }
  }, []);

  const signOutUser = useCallback(async () => {
    try {
      await signOut(auth);
      setWorkspaceReady(false);
      setStatus('signed-out');
      setError(null);
      onToast?.('Signed out of Cloud Sync (local data preserved)');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-out failed.');
    }
  }, [onToast]);

  const pushLocalToCloud = useCallback(
    async (snapshot?: TMSStoreState) => {
      const u = userRef.current;
      if (!u || !workspaceReadyRef.current) return;
      const target = snapshot ?? storeRef.current;
      const uid = u.uid;
      setStatus('syncing');
      try {
        const wsRef = doc(db, 'workspaces', uid);
        const wsPayload = sanitizeWorkspacePayload(
          uid,
          target.policy,
          target.selectedMonth,
          target.lastSyncAt,
          false
        );
        delete wsPayload.ownerId;
        await updateDoc(wsRef, wsPayload);
        await uploadAllBatches(uid, target);
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
        onToast?.('All local data synced to cloud');
      } catch (err) {
        captureError(err, OperationType.WRITE, `workspaces/${uid}`);
      }
    },
    [uploadAllBatches, captureError, onToast]
  );

  const syncPolicy = useCallback(
    async (policy: PayrollPolicy, selectedMonth: string, lastSyncAt: string | null) => {
      const u = userRef.current;
      if (!u || !workspaceReadyRef.current) return;
      const path = `workspaces/${u.uid}`;
      setStatus('syncing');
      try {
        const wsPayload = sanitizeWorkspacePayload(
          u.uid,
          policy,
          selectedMonth,
          lastSyncAt,
          false
        );
        delete wsPayload.ownerId;
        await updateDoc(doc(db, 'workspaces', u.uid), wsPayload);
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      } catch (err) {
        captureError(err, OperationType.UPDATE, path);
      }
    },
    [captureError]
  );

  const syncEmployee = useCallback(
    async (profile: EmployeeProfile, previousUserId?: number) => {
      const u = userRef.current;
      if (!u || !workspaceReadyRef.current) return;
      const empId = `emp_${profile.userId}`;
      const path = `workspaces/${u.uid}/employees/${empId}`;
      setStatus('syncing');
      try {
        await setDoc(doc(db, 'workspaces', u.uid, 'employees', empId), sanitizeEmployeePayload(u.uid, profile));
        if (previousUserId !== undefined && previousUserId !== profile.userId) {
          await deleteDoc(doc(db, 'workspaces', u.uid, 'employees', `emp_${previousUserId}`));
        }
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      } catch (err) {
        captureError(err, OperationType.WRITE, path);
      }
    },
    [captureError]
  );

  const deleteEmployeeDoc = useCallback(
    async (userId: number) => {
      const u = userRef.current;
      if (!u || !workspaceReadyRef.current) return;
      const empId = `emp_${userId}`;
      const path = `workspaces/${u.uid}/employees/${empId}`;
      setStatus('syncing');
      try {
        await deleteDoc(doc(db, 'workspaces', u.uid, 'employees', empId));
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      } catch (err) {
        captureError(err, OperationType.DELETE, path);
      }
    },
    [captureError]
  );

  const syncAdjustment = useCallback(
    async (key: string, adj: ManualAdjustment | null) => {
      const u = userRef.current;
      if (!u || !workspaceReadyRef.current) return;
      const docId = sanitizeDocId(key, 'adj');
      const path = `workspaces/${u.uid}/adjustments/${docId}`;
      setStatus('syncing');
      try {
        const ref = doc(db, 'workspaces', u.uid, 'adjustments', docId);
        if (!adj) {
          await deleteDoc(ref);
        } else {
          const payload = sanitizeAdjustmentPayload(u.uid, adj);
          if (payload) {
            await setDoc(ref, payload);
          }
        }
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      } catch (err) {
        captureError(err, adj ? OperationType.WRITE : OperationType.DELETE, path);
      }
    },
    [captureError]
  );

  const syncHoliday = useCallback(
    async (holiday: OfficialHoliday) => {
      const u = userRef.current;
      if (!u || !workspaceReadyRef.current) return;
      const docId = sanitizeDocId(holiday.id, 'hol');
      const path = `workspaces/${u.uid}/holidays/${docId}`;
      setStatus('syncing');
      try {
        const payload = sanitizeHolidayPayload(u.uid, holiday);
        if (payload) {
          await setDoc(doc(db, 'workspaces', u.uid, 'holidays', docId), payload);
        }
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      } catch (err) {
        captureError(err, OperationType.WRITE, path);
      }
    },
    [captureError]
  );

  const deleteHolidayDoc = useCallback(
    async (id: string) => {
      const u = userRef.current;
      if (!u || !workspaceReadyRef.current) return;
      const docId = sanitizeDocId(id, 'hol');
      const path = `workspaces/${u.uid}/holidays/${docId}`;
      setStatus('syncing');
      try {
        await deleteDoc(doc(db, 'workspaces', u.uid, 'holidays', docId));
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      } catch (err) {
        captureError(err, OperationType.DELETE, path);
      }
    },
    [captureError]
  );

  const syncPunches = useCallback(
    async (punches: RawPunch[], lastSyncAt?: string | null) => {
      const u = userRef.current;
      if (!u || !workspaceReadyRef.current) return;
      const uid = u.uid;
      const batches = groupPunchesIntoBatches(punches);
      setStatus('syncing');
      try {
        const CHUNK = 350;
        for (let i = 0; i < batches.length; i += CHUNK) {
          const slice = batches.slice(i, i + CHUNK);
          const wb = writeBatch(db);
          for (const b of slice) {
            wb.set(doc(db, 'workspaces', uid, 'punchBatches', b.batchId), {
              ownerId: uid,
              month: b.month,
              userId: b.userId,
              timestamps: b.timestamps,
              source: b.source,
              updatedAt: serverTimestamp(),
            });
          }
          await wb.commit();
        }
        if (lastSyncAt) {
          await updateDoc(doc(db, 'workspaces', uid), {
            lastSyncAt: lastSyncAt.slice(0, 40),
            updatedAt: serverTimestamp(),
          });
        }
        setLastCloudSyncAt(new Date().toISOString());
        setStatus('synced');
      } catch (err) {
        captureError(err, OperationType.WRITE, `workspaces/${uid}/punchBatches`);
      }
    },
    [captureError]
  );

  return {
    user,
    authReady,
    status,
    error,
    lastCloudSyncAt,
    signInWithGoogle,
    signOutUser,
    pushLocalToCloud,
    syncPolicy,
    syncEmployee,
    deleteEmployeeDoc,
    syncAdjustment,
    syncHoliday,
    deleteHolidayDoc,
    syncPunches,
  };
}
