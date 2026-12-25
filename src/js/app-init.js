/**
 * src/js/app-init.js
 * 案件画面(app.html)専用の初期化入口。
 */
import { applyAppVersionDisplay } from './app-version.js';
import { bindAppUpdateEvents } from './app-update.js';
import { initializePwa } from './pwa/pwa-controller.js';
import { showTab, bindTabEvents } from './ui/tabs.js';
import { bindDrawerEvents } from './ui/drawer.js';
import { bindProjectPanelEvents } from './ui/project-panel.js';
import { beginLoading, endLoading } from './ui/loading-ui.js';
import { initializeProjectManagement, captureInitialProjectSession, openProjectById } from './projects/project-controller.js';
import { initializeProjectSidePanelController } from './projects/project-side-panel-controller.js';
import { initializeProjectEntryUi } from './projects/project-entry-ui.js';
import { initializeFirestoreProjectBrowser } from './projects/firestore-project-browser.js';
import { initializeOneDriveProjectBrowser } from './projects/onedrive-project-browser.js';
import { initializeProjectTransfer } from './projects/project-transfer.js';
import { getOpenProjectId, openHomePage } from './projects/project-navigation.js';
import { getProject, getCurrentProject } from './projects/project-store.js';
import { bindModalEvents } from './ui/modal.js';
import { bindAuthUiEvents } from './ui/auth-ui.js';
import { initializeFinishTable } from './finish-table/finish-table-controller.js';
import { initializeFinishTableScrollState } from './finish-table/finish-table-scroll-state.js';
import { initializeRoomNoteEditor } from './finish-table/room-note-editor.js';
import { initializeRecordView } from './record-view/record-view-controller.js';
import { initializeMaterialList } from './materials/material-list-controller.js';
import { initializeMaterialOperations } from './materials/material-operations-controller.js';
import { initializePhotoTab } from './photos/photo-controller.js';
import { configurePhotoLocalStore } from './photos/photo-local-store.js';
import { initializePhotoOneDriveSync } from './photos/photo-onedrive-sync.js';
import { initializeOutputTab } from './output/output-controller.js';
import { initializeAnalysisImport } from './analysis/analysis-import-controller.js';
import { initializeExcelIntegration } from './excel/excel-integration-controller.js';
import { initializeSettingsTab } from './settings/settings-controller.js';
import { initializeTheme, bindThemeControls } from './ui/theme.js';
import { bindSyncStatusUi } from './ui/sync-ui.js';
import { bindDeviceUi } from './ui/device-ui.js';
import { bindHeaderEditUi } from './ui/header-edit-ui.js';
import { initializeHeaderVisibility } from './ui/header-visibility.js';
import { initializeDeviceIdentity } from './device-code.js';
import { initializeNetworkStatusEvents, activateProjectSyncStatus } from './sync/sync-status.js';
import { initializeSampleProjectSnapshot } from './demo/sample-session.js';
import { initializeOneDriveConnection } from './onedrive/onedrive-connection.js';
import { initializeOneDriveProjectIntegration } from './onedrive/onedrive-project.js';
import { initializeSystemDataBackup } from './onedrive/system-data-backup.js';
import { ensureHomeReturnControl } from './home/home-return-control.js';
import { startLocalDataOrExplain } from './local-data/local-start.js';
import { initializeGuide, startRequestedTutorialIfNeeded } from './guide/guide-controller.js';

async function initProjectApp() {
  const projectId = getOpenProjectId();
  if (!projectId) {
    void openHomePage({ replace: true });
    return;
  }

  const main = document.querySelector('.main');
  if (main) main.style.visibility = 'hidden';
  const loadingToken = beginLoading('起動しています…', { delay: 0 });
  try {
    if (!(await startLocalDataOrExplain())) return;
    void initializePwa();
    initializeTheme();
    initializeDeviceIdentity();
    applyAppVersionDisplay();
    initializeNetworkStatusEvents();
    activateProjectSyncStatus(projectId);
    bindSyncStatusUi();
    bindDeviceUi();
    bindHeaderEditUi();
    initializeHeaderVisibility();
    bindTabEvents();
    bindDrawerEvents();
    bindThemeControls();
    bindProjectPanelEvents();

    initializeProjectEntryUi();
    bindModalEvents();

    initializeSampleProjectSnapshot();
    initializeGuide();
    initializeProjectManagement();
    initializeProjectSidePanelController();
    initializeFirestoreProjectBrowser();
    initializeOneDriveProjectBrowser();
    initializeProjectTransfer();
    bindAppUpdateEvents();
    bindAuthUiEvents();

    initializeOneDriveConnection();
    initializeOneDriveProjectIntegration();

    configurePhotoLocalStore({
      getProjectId: () => String(getCurrentProject()?.projectId || '')
    });

    initializeFinishTable();
    initializeFinishTableScrollState();
    initializeRoomNoteEditor();
    initializeMaterialList();
    initializeMaterialOperations();
    initializeRecordView();
    initializePhotoTab();
    initializePhotoOneDriveSync();
    initializeOutputTab();
    initializeAnalysisImport();
    initializeExcelIntegration();
    initializeSettingsTab();

    ensureHomeReturnControl();

    if (!getProject(projectId)) {
      activateProjectSyncStatus('');
      await openHomePage({ replace: true });
      return;
    }

    if (await openProjectById(projectId) === false) {
      activateProjectSyncStatus('');
      await openHomePage({ replace: true });
      return;
    }
    showTab('finish');
    if (main) main.style.visibility = '';
    if (!getCurrentProject()?.projectId) activateProjectSyncStatus('');
    await startRequestedTutorialIfNeeded();
    initializeSystemDataBackup();
    window.addEventListener('pagehide', captureInitialProjectSession);
  } finally {
    if (main) main.style.visibility = '';
    endLoading(loadingToken);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void initProjectApp(), { once: true });
} else {
  void initProjectApp();
}
