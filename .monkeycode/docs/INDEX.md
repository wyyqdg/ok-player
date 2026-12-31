# 网易云自动管理面板 · 文档索引

| 阅读目标                           | 文件                                     |
| ---------------------------------- | ---------------------------------------- |
| 部署、首次登录、定时与备份         | 根目录 [README.md](../../README.md)      |
| 原生与 Docker 部署、迁移、备份恢复 | [部署运维.md](模块/部署运维.md)          |
| 运行结构和数据流                   | [ARCHITECTURE.md](ARCHITECTURE.md)       |
| 管理接口、任务端点和 CLI 参数      | [INTERFACES.md](INTERFACES.md)           |
| 开发依赖、测试、故障排查           | [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) |
| 页面入口与开发代理                 | [README.md](../../frontend/README.md)    |
| 签到范围、顺序、跨日和中断         | [每日总控.md](模块/每日总控.md)          |
| 只读检查和独立播放的区别           | [播放核验.md](模块/播放核验.md)          |
| Compose、开发监督器与 API 同步     | [服务同步.md](模块/服务同步.md)          |
| 完成判据和收尾快照                 | [完成证据.md](专有概念/完成证据.md)      |
| 领取意图、受理和结算               | [奖励回执.md](专有概念/奖励回执.md)      |

上游是 `MFC-Creations/NeteaseCloudMusicApi` 的 `main`，本版核对基线 `4.42.1`（`9140952dd469dbd3a8d1979fc3ea03bb3582eb9c`）。具体检出以 `git -C backend-api rev-parse HEAD` 为准。接口目录会随检出的模块变化，离线测试只验证本地映射和执行逻辑，不代表所有接口都在平台实测过。
