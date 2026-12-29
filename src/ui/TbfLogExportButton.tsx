import { exportTbfLog, isTbfEnabled } from '../prototypes/tbfLog';

/** `tbf=1` のときだけ出す計測ログの書き出し。通常起動では描画しない。 */
export function TbfLogExportButton() {
  if (!isTbfEnabled()) return null;
  return (
    <button
      type="button"
      className="btn tbf-log-export"
      data-testid="tbf-log-export"
      onClick={() => {
        exportTbfLog();
      }}
    >
      ログを書き出す
    </button>
  );
}
