import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AudioProvider } from './audio/AudioProvider';
import { installGame } from './game';
import { initializeMetaPersistence } from './state/metaPersistence';
import { initializeReplayPersistence } from './state/replayPersistence';
import { initializeRunPersistence } from './state/runPersistence';
import './styles.css';
import { applyVisualTokenCssVariables } from './render/visualTokens';
import { initTbfLog } from './prototypes/tbfLog';

// CSS と Pixi が同じ表示用トークンを参照するよう、DOM の描画開始前に custom property を注入する。
applyVisualTokenCssVariables(document.documentElement);

// 専用のR&D実験では通常ランの生成・永続化を起動しない。
const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);
const experiment = new URLSearchParams(window.location.search).get('rd');
if (experiment === 'agent-dat') {
  const { AgentWorkflowDatLab } = await import('./ui/AgentWorkflowDatLab');
  root.render(
    <React.StrictMode>
      <AgentWorkflowDatLab />
    </React.StrictMode>,
  );
} else if (import.meta.env.DEV && experiment === 'release-forecast') {
  const { ReleaseForecastLab } = await import('./ui/ReleaseForecastLab');
  root.render(
    <React.StrictMode>
      <ReleaseForecastLab />
    </React.StrictMode>,
  );
} else if (import.meta.env.DEV && experiment === 'office-build') {
  const { OfficeBuildLab } = await import('./ui/OfficeBuildLab');
  root.render(
    <React.StrictMode>
      <OfficeBuildLab />
    </React.StrictMode>,
  );
} else {
  // E2E / デバッグ用の決定論フックは従来どおり同期的に公開する。
  const game = installGame({ metaReady: false });
  const [metaBoot, runBoot, replayBoot] = await Promise.all([
    initializeMetaPersistence(),
    initializeRunPersistence(),
    initializeReplayPersistence(),
  ]);
  game.attachMetaPersistence(metaBoot.meta, metaBoot.storage, {
    sessionOnly: metaBoot.sessionOnly,
    durableStorage: metaBoot.durableStorage,
    loadedFromDevice: metaBoot.loadedFromDevice,
  });
  game.attachRunPersistence(runBoot.storage, runBoot.save, runBoot.issue, {
    sessionOnly: runBoot.sessionOnly,
    durableStorage: runBoot.durableStorage,
  });
  await game.attachReplay(replayBoot.storage, {
    sessionOnly: replayBoot.sessionOnly,
    durableStorage: replayBoot.durableStorage,
  });

  initTbfLog();
  root.render(
    <React.StrictMode>
      <AudioProvider>
        <App game={game} />
      </AudioProvider>
    </React.StrictMode>,
  );
}
