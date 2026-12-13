6import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, LogOut } from 'lucide-react';
import { useAuth } from './auth/useAuth';
import { StorageWarning } from './components/StorageWarning';
import type { ParsedUpload } from './lib/xlsxIO';
import { ROLE_LABEL, classesFor } from './auth/users';
import { setAuditActor } from './lib/audit';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Header } from './components/Header';
import { LoginScreen } from './components/LoginScreen';
import { MenuDrawer, type Panel } from './components/MenuDrawer';
import { SheetViewer } from './components/SheetViewer';
import type { ReadingPreset } from './components/ReadingCheck';
import { ToastView } from './components/Toast';
import { VoiceHub } from './components/VoiceHub';
import { inspectWorkbook } from './agent';
import { useShikshaStore } from './store/useShikshaStore';
import { REPORTS_TAB, SMS_TAB } from './types';

// Screens opened from the menu load on first use, so the first screen appears sooner on a slow
// phone (SF-33). The service worker keeps them for offline use.
const ImportDialog = lazy(() => import('./components/ImportDialog').then((m) => ({ default: m.ImportDialog })));
const ActivityLog = lazy(() => import('./components/ActivityLog').then((m) => ({ default: m.ActivityLog })));
const HeadteacherView = lazy(() => import('./components/HeadteacherView').then((m) => ({ default: m.HeadteacherView })));
const StaffModal = lazy(() => import('./components/StaffModal').then((m) => ({ default: m.StaffModal })));
const ManageModal = lazy(() => import('./components/ManageModal').then((m) => ({ default: m.ManageModal })));
const SettingsModal = lazy(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })));
const StudentsModal = lazy(() => import('./components/StudentProfile').then((m) => ({ default: m.StudentsModal })));

const PANEL_TITLE: Record<Panel, string> = { sheet: 'Live register', sms: 'Parent messages', reports: 'Reports' };

/** Tailwind's `lg` breakpoint: the two-pane desktop layout starts here. */
const DESKTOP_QUERY = '(min-width: 1024px)';
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(DESKTOP_QUERY);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
}

export default function App() {
  const store = useShikshaStore();
  // The register grid is heavy. On a phone the side pane is only hidden by CSS, so it used to be
  // mounted there too, and twice while a panel was open (SF-44). Each layout now mounts its own.
  const isDesktop = useIsDesktop();
  const auth = useAuth();
  const user = auth.user;
  const isHead = user?.role === 'headteacher';
  const [staffOpen, setStaffOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  // Every logged action is attributed to whoever is logged in right now.
  if (user) setAuditActor(user.name, ROLE_LABEL[user.role]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manageTab, setManageTab] = useState<'students' | 'classes' | null>(null);
  const [pendingUpload, setPendingUpload] = useState<ParsedUpload | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [headteacherOpen, setHeadteacherOpen] = useState(false);
  /** Students modal: undefined = closed, null = the list, a name = that student's profile. */
  const [profile, setProfile] = useState<string | null | undefined>(undefined);
  const [readingRequest, setReadingRequest] = useState<(ReadingPreset & { nonce: number; scope: string }) | null>(null);
  const voiceScope = JSON.stringify([user?.id, store.workbook.classLabel, store.attendanceDate]);

  // Global keyboard shortcuts: Ctrl/Cmd+M opens Manage, Ctrl/Cmd+Z (outside text inputs) undoes last commit.
  const undoLast = store.undoToast ?? store.undoLast;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setManageTab((t) => (t ? null : 'students'));
      } else if (e.key.toLowerCase() === 'z' && !e.shiftKey && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        e.preventDefault();
        undoLast();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undoLast]);

  const { readWorkbookFile, setActiveTab, workbook } = store;
  const handleUpload = useCallback(
    async (file: File) => {
      const wb = await readWorkbookFile(file);
      if (wb) setPendingUpload(wb);
    },
    [readWorkbookFile],
  );

  const openPanel = useCallback(
    (p: Panel, tab?: 'marks' | 'diary') => {
      const roles = inspectWorkbook(workbook);
      const sheetTab = (tab === 'marks' ? roles.marks?.name : tab === 'diary' ? roles.diary?.name : undefined) ?? workbook.sheets[0]?.name ?? SMS_TAB;
      setActiveTab(p === 'sms' ? SMS_TAB : p === 'reports' ? REPORTS_TAB : sheetTab);
      setPanel(p);
    },
    [setActiveTab, workbook],
  );

  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const closeManage = useCallback(() => setManageTab(null), []);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const cancelUpload = useCallback(() => setPendingUpload(null), []);
  const cancelReset = useCallback(() => setConfirmReset(false), []);
  // Clearing the register is a headteacher action: teachers get no button and no dialog.
  const requestReset = useCallback(() => {
    if (user?.role === 'headteacher') setConfirmReset(true);
  }, [user?.role]);

  // Role-based access: scope the store to this user's classes and stamp their name on commits.
  // The store checks every change against this session itself; the UI only hides what it refuses.
  const { startSession, endSession, switchClass, activeClassLabel, classList } = store;
  const allowed = user ? classesFor(user, classList.map((c) => c.label)) : [];
  const allowedKey = allowed.join('|');
  const userClassesKey = user?.classes.join('|') ?? '';
  // Layout effect: the session is in place before the browser paints or any tap can reach an action.
  useLayoutEffect(() => {
    if (user) startSession({ name: user.name, role: user.role, classes: user.classes });
    else endSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.name, user?.role, userClassesKey, startSession, endSession]);
  useEffect(() => {
    if (user?.role === 'teacher' && allowed.length > 0 && !allowed.includes(activeClassLabel)) switchClass(allowed[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, allowedKey, activeClassLabel]);
  // Headteachers land on the school overview.
  useEffect(() => {
    if (user?.role === 'headteacher') setHeadteacherOpen(true);
  }, [user?.id, user?.role]);

  const logout = useCallback(() => {
    // Shared phone: the next person must not see this person's draft, transcript or review.
    store.clearSession();
    store.endSession();
    setMenuOpen(false);
    setPanel(null);
    setHeadteacherOpen(false);
    setProfile(undefined);
    setReadingRequest(null);
    setManageTab(null);
    setStaffOpen(false);
    setActivityOpen(false);
    auth.logout();
  }, [store, auth]);

  if (!user) return <LoginScreen auth={auth} />;
  if (!isHead && allowed.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-canvas p-6 text-center">
        <p className="text-lg font-bold text-ink">No class is assigned to {user.name} yet.</p>
        <p className="text-sm text-slate-600">Ask the headteacher to assign your class in Staff &amp; PINs.</p>
        <button type="button" onClick={logout} className="btn-primary min-h-11">
          <LogOut size={18} aria-hidden />
          Switch user
        </button>
      </div>
    );
  }

  // A teacher must never see another class's register, not even for the moment it takes to switch.
  if (!isHead && !allowed.includes(store.workbook.classLabel)) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas p-6 text-center">
        <p className="text-base font-semibold text-slate-600">Opening your class…</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-canvas">
      <Header
        classLabel={store.workbook.classLabel}
        classLabels={store.visibleClasses.map((c) => c.label)}
        online={store.online}
        userName={user.name}
        onSwitchClass={store.switchClass}
        onOpenMenu={() => setMenuOpen(true)}
      />

      {/* Phone: one column. Laptop/projector: the live register sits beside it so cells visibly update. */}
      <StorageWarning problem={store.storageProblem} onBackup={store.exportXlsx} />

      <main className="min-h-0 flex-1 lg:grid lg:grid-cols-[minmax(420px,520px)_1fr]">
        <section aria-label="Voice" className="scrollbar-thin relative h-full overflow-y-auto lg:border-r lg:border-slate-200">
          <VoiceHub
            key={voiceScope}
            covered={menuOpen || !!manageTab || settingsOpen || !!pendingUpload || confirmReset || headteacherOpen || profile !== undefined || activityOpen || staffOpen || (!!panel && !isDesktop) || !!store.leavePrompt}
            store={store}
            onOpenManage={() => setManageTab('students')}
            onOpenProfile={(name) => setProfile(name)}
            onOpenPanel={openPanel}
            onOpenStudents={() => setProfile(null)}
            onBackToOverview={isHead ? () => setHeadteacherOpen(true) : null}
            readingRequest={readingRequest?.scope === voiceScope ? readingRequest : null}
          />
        </section>
        {isDesktop && (
          <section aria-label="Live register" className="hidden h-full min-h-0 lg:block">
            <SheetViewer store={store} onRequestReset={isHead ? requestReset : null} />
          </section>
        )}
      </main>

      {panel && !isDesktop && (
        <div className="fixed inset-0 z-30 flex flex-col bg-canvas lg:hidden" role="dialog" aria-label={PANEL_TITLE[panel]}>
          <div className="flex shrink-0 items-center gap-2 bg-ink px-2 py-2 text-white">
            <button type="button" onClick={() => setPanel(null)} className="icon-btn hover:bg-white/15">
              <ArrowLeft size={20} aria-hidden />
              <span className="sr-only">Back</span>
            </button>
            <span className="text-base font-bold">{PANEL_TITLE[panel]}</span>
          </div>
          <div className="min-h-0 flex-1">
            <SheetViewer store={store} onRequestReset={isHead ? requestReset : null} />
          </div>
        </div>
      )}

      <MenuDrawer
        open={menuOpen}
        onClose={closeMenu}
        onManage={() => setManageTab('students')}
        onHeadteacher={() => setHeadteacherOpen(true)}
        onStaff={() => setStaffOpen(true)}
        onActivity={() => setActivityOpen(true)}
        onLogout={() => store.guardLeave('log out', logout)}
        userName={user.name}
        isHeadteacher={isHead}
        onSettings={() => setSettingsOpen(true)}
        onUpload={(file) => void handleUpload(file)}
        onExport={store.exportXlsx}
        onLoadDemo={store.loadDemoClasses}
        onClear={requestReset}
      />

      <Suspense fallback={null}>
      {headteacherOpen && isHead && <HeadteacherView store={store} open onClose={() => setHeadteacherOpen(false)} />}

      {profile !== undefined && <StudentsModal
        store={store}
        open
        name={profile ?? null}
        onClose={() => setProfile(undefined)}
        onReadingCheck={(student) => setReadingRequest({ student, level: 2, nonce: Date.now(), scope: voiceScope })}
      />}

      {settingsOpen && <SettingsModal open settings={store.settings} onSave={store.updateSettings} onClose={closeSettings} />}

      {activityOpen && <ActivityLog
        open
        onClose={() => setActivityOpen(false)}
        visibleClasses={store.visibleClasses.map((c) => c.label)}
        me={user.name}
        isHeadteacher={isHead}
      />}

      {staffOpen && isHead && <StaffModal
        auth={auth}
        open
        classLabels={store.classList.map((c) => c.label)}
        onClose={() => setStaffOpen(false)}
        onSaved={(msg) => store.showToast(msg, 'ok')}
      />}

      {manageTab !== null && <ManageModal
        open
        initialTab={manageTab ?? 'students'}
        store={store}
        classList={store.classList}
        activeClassLabel={store.activeClassLabel}
        onClose={closeManage}
        canManageClasses={isHead}
        onClassRenamed={(oldLabel, newLabel) => auth.renameClassForStaff(oldLabel, newLabel)}
        onClassDeleted={(label) => auth.renameClassForStaff(label, null)}
      />}

      {pendingUpload && <ImportDialog
        upload={pendingUpload}
        classLabels={store.classList.map((c) => c.label)}
        studentCount={store.classStudentCount}
        onCancel={cancelUpload}
        onConfirm={(label, workbook) => {
          if (pendingUpload && store.importWorkbook({ ...pendingUpload, workbook }, label)) setPendingUpload(null);
        }}
      />}
      </Suspense>
      <ConfirmDialog
        open={confirmReset}
        title="Clear register?"
        body="This clears all classes, students, SMS queue, undo stack and sync log on this device. It cannot be undone. Use 'Load demo classes' in the menu to start over with sample data."
        confirmLabel="Clear Register"
        tone="danger"
        onCancel={cancelReset}
        onConfirm={() => {
          if (isHead) store.resetDemo();
          setConfirmReset(false);
        }}
      />

      <ConfirmDialog
        open={store.leavePrompt !== null}
        title="Discard unsaved attendance?"
        body={`You have ${store.draftChanges} attendance change${store.draftChanges === 1 ? '' : 's'} for Class ${store.workbook.classLabel} that ${store.draftChanges === 1 ? 'is' : 'are'} not saved. If you ${store.leavePrompt?.what ?? 'leave'} now, they are thrown away and the register stays as it was.`}
        confirmLabel="Discard and continue"
        tone="danger"
        onCancel={store.cancelLeave}
        onConfirm={store.confirmLeave}
      />

      <ToastView toast={store.toast} onUndo={store.undoToast} onClose={() => store.setToast(null)} />
    </div>
  );
}
