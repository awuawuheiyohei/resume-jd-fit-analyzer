# Resume–JD Fit Analyzer — 面试一页纸

> 上传简历（PDF/图片）+ 一段 JD，流式输出**可审计**的匹配分数、技能证据、改写建议与针对性面试题。核心卖点：**确定性打分 + 逐字证据校验 + 双模型流水线**。

## 技术栈
Next.js 16（App Router）· TypeScript strict（`noUncheckedIndexedAccess`、零 `any`）· Tailwind 4 · `@google/genai` · Zod 4 · Vitest 5 · Playwright · PostgreSQL + pgvector（可选）/ 本地 JSON 原子兜底。

## 端到端数据流
`UI 上传 → /api/analyze（服务端持 Key）→ 校验 + SHA-256 缓存 → Flash 提取 canonicalResumeText → Pro 流式推理 → 确定性打分 + 字符偏移校验 → embedding → 存储（PG/JSON）→ NDJSON 流式回传 UI`

## 三条真实 API 链路（`npm run verify:live`）

| 链路 | 对应源码 | 验证点 |
|---|---|---|
| ① Flash 提取 | `extractResume` | `interactions.create` + `response_format` JSON schema + `temperature:0`/`seed:42` → `JSON.parse` 校验 |
| ② Pro 流式 | `analyzeFit` | `stream:true` + `step.delta` 事件累积 + 流式 JSON 拼接后解析 |
| ③ Embedding | `embedText` | `models.embedContent` + `outputDimensionality=768` + `taskType` |

脚本从 `.env.local` 读 Key（不打印），占位值时安全中止；全通过退出 0，任一失败退出 1。它验证的是**类型检查和 mock 测试抓不到**的东西：模型名是否失效、schema 是否被拒、流式事件结构是否变化。

```mermaid
flowchart LR
    subgraph L1[链路 1 · Flash 提取]
        A1[简历文本输入] --> B1[interactions.create<br/>response_format schema] --> C1[JSON.parse 校验<br/>isReadable]
    end
    subgraph L2[链路 2 · Pro 流式]
        A2[JD + 简历<br/>system_instruction] --> B2[create stream:true<br/>step.delta 事件流] --> C2[拼接 JSON 解析<br/>verdict]
    end
    subgraph L3[链路 3 · Embedding]
        A3[文本 ping] --> B3[models.embedContent<br/>outputDimensionality 768] --> C3[向量维度校验<br/>dims=768]
    end
```

## 五个工程决策（面试怎么讲）

1. **双模型分工**：Flash 做多模态提取（免 Tesseract/pdfjs），Pro 做评分推理。取舍：多一次往返约 2–4s，换来故障隔离与成本优化。
2. **确定性打分**：TypeScript 固定权重 45/25/20/10 + 技能覆盖率，`temperature:0`、`seed:42`、SHA-256 缓存。取舍：非传统背景的细腻度下降，靠改权重而非调 prompt。缓存键含模型名 + prompt 指纹，换模型自动失效。
3. **服务端字符偏移校验**：不信 LLM 给的索引，要求逐字引用，服务端 `resolveSourceSpan` 算 `[start..end]` 并验证 slice。取舍：意译不算 verified——故意暴露幻觉。
4. **Zod 边界 + 零 any**：所有 Gemini / NDJSON / 存储出口 `unknown → .parse()`。取舍：多写 schema 样板，换边界处拦截格式漂移。
5. **仓储抽象**：`PostgresAnalysisRepository`（vector(768)，`<=>` 余弦）与 `JsonAnalysisRepository`（原子写 + 内存 O(N) 余弦）同接口。取舍：零配置本地开发，同时保留 pgvector 生产扩展能力。

## 验证命令
`npm test`（单测）· `npm run typecheck` · `npm run lint` · `npm run build` · `npm run test:e2e`（mock）· `npm run verify:live`（真实 Key）

## 依赖安全与验证记录

升级 Next.js 15→16.5.1、Zod 3→4.6.7、Vitest 3→5.1.2，`npm audit` 从 14 项漏洞降为 **0 漏洞**。主版本升级后的兼容性修复：

- ESLint 配置从 `FlatCompat` 改为 Next 16 原生 flat config 导入（消除循环引用）。
- 按新 `react-hooks/set-state-in-effect` 规则修正两处组件状态同步反模式。
- 为 `path.resolve()` 运行时路径加 `turbopackIgnore` 注释，消除构建期项目追踪警告。

升级后验证结果：

| 检查 | 结果 |
|---|---|
| `npm audit` | 0 漏洞 |
| `npm run lint` | 通过 |
| `npm run typecheck` | 通过 |
| `npm test` | 6 个文件 / 22 项通过 |
| `npm run build` | 通过，4 条路由生成 |

> 注 1：GitHub 推送钩子当时仍显示旧的 14 项漏洞，那是基于旧依赖快照的即时提示；Dependabot 需重新扫描。以刷新后的 Security 页与本地 `npm audit`（0 漏洞）为准。
>
> 注 2：`npm run verify:live` 的三条真实链路需填入真实 `GEMINI_API_KEY` 后执行；当前 `.env.local` 为占位值，脚本会安全中止。
