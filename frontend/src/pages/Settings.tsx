import {
  Check,
  Clock3,
  Database,
  FileLock2,
  Server,
  ShieldCheck,
  TerminalSquare,
} from 'lucide-react';
import { Notice } from '../components/Frame';
import { fullTime } from '../display';
import type { PanelProps } from '../types';

const checks = [
  '管理会话使用 HttpOnly、SameSite=Strict Cookie，不写入浏览器本地存储',
  '写操作要求同源请求和 X-OK-Player 请求头，默认仅监听回环地址',
  '账号文件保存在私有 data 目录，部署时以只读根文件系统和持久卷运行',
  '二维码票据与登录会话绑定，并设置有效期，过期后需要重新获取',
];

export function Settings({ data }: PanelProps) {
  return (
    <div className="settings-grid">
      <section className="card pad stack">
        <span className="eyebrow">运行环境</span>
        <h2 className="row">
          <Server size={20} />
          网易云自动管理面板
        </h2>
        <div className="setting-list">
          <div>
            <span>服务器时间</span>
            <b>{fullTime(data.now)}</b>
          </div>
          <div>
            <span>接口调用方式</span>
            <b>
              {{ builtin: '内置模块', external: '外接服务', custom: '自定义适配器' }[
                data.apiMode
              ] ?? '未知'}
            </b>
          </div>
          <div>
            <span>内置接口版本</span>
            <b>{data.apiVersion}</b>
          </div>
          <div>
            <span>已收录接口</span>
            <b>
              {data.routeCount} 项 · 上游 {data.upstreamCount} 项
            </b>
          </div>
          <div>
            <span>后台播放</span>
            <b>{data.supportsPlayback ? '当前平台支持' : '当前平台不支持'}</b>
          </div>
        </div>
        <p className="hint">
          数量和版本来自内置接口目录，不代表每个接口都已验证可用。
          {data.apiMode === 'external' &&
            '当前请求发往 PROJECT_API_URL 指定的服务，请单独核对其版本。'}
        </p>
        <p className="hint">
          Windows 可用于签到、任务和本地网页预览；完整后台播放依赖 Linux 进程与信号能力。
        </p>
      </section>

      <section className="card pad stack">
        <h2 className="row">
          <ShieldCheck size={20} />
          安全状态
        </h2>
        <ul className="check-list">
          {checks.map((text) => (
            <li key={text}>
              <Check size={16} />
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <Notice>
          面板不会展示已保存的
          Cookie，也没有任意接口代理。请只绑定本人账号，并定期让旧登录会话失效后重新扫码。
        </Notice>
      </section>

      <section className="card pad stack">
        <h2 className="row">
          <TerminalSquare size={20} />
          部署与维护
        </h2>
        <div className="steps">
          <div>
            <b>Docker Compose</b>
            <p>
              在 Linux 服务器克隆项目后，在项目根目录运行 <code>bash deploy.sh</code>。
              首次部署会生成私有配置并检查服务健康；数据保存在命名卷，升级前先备份。
            </p>
          </div>
          <div>
            <b>Linux 原生 · 无需 Docker</b>
            <p>
              准备 Node.js 24、FFmpeg 和用户级 systemd，按 README 开启用户驻留后，以普通用户运行
              <code> bash deploy-native.sh</code>。更新用{' '}
              <code>bash deploy-native.sh --update</code>。 数据保存在仓库的 <code>data/</code>
              ，不会自动导入 Docker 卷。两种方式只选一种。
            </p>
          </div>
          <div>
            <b>健康检查</b>
            <p>
              两种部署方式都可检查 <code>/healthz</code>。公网部署必须启用 HTTPS，并设置
              <code> PANEL_ORIGIN</code> 为实际外部地址。
            </p>
          </div>
          <div>
            <b>每日计划</b>
            <p>
              定时由服务端按北京时间调度，不需要浏览器保持打开。修改计划后确认“下次运行”时间，服务重启只补当天错过的计划。
            </p>
          </div>
        </div>
      </section>

      <section className="card pad stack">
        <h2 className="row">
          <Database size={20} />
          数据与备份
        </h2>
        <div className="setting-list">
          <div>
            <span>账号存储</span>
            <b>
              <FileLock2 size={15} /> 私有数据目录
            </b>
          </div>
          <div>
            <span>默认监听</span>
            <b>127.0.0.1:8787</b>
          </div>
          <div>
            <span>调度时区</span>
            <b>
              <Clock3 size={15} /> Asia/Shanghai
            </b>
          </div>
        </div>
        <p className="hint">
          备份时应同时保留账号文件和运行数据；不要将数据目录、环境变量或日志提交到公开仓库。恢复后请先验证账号，再开启自动计划。
        </p>
      </section>
    </div>
  );
}
