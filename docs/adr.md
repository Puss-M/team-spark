# 架构决策记录（ADR）

这里的每一条都对应仓库里一处真实代码。写下来是为了回答"为什么这么做"，
而不是"做了什么"——后者读代码就够了。

---

## ADR-001 — 身份用 Supabase Auth，但保留匿名试用

**背景。** 原实现的"用户"是输入框里随手打的名字，存在 localStorage。
`is_public: false` 的私密灵感在数据库层面没有任何保护：任何人都能读到，
连"这是谁的"都判断不了。

**决策。** 采用 Supabase Auth（email magic link）+ RLS 作为唯一可信身份来源，
同时保留**匿名发布**：`ideas.author_id` 可为 `NULL`，代表注册前的访客投稿。

**理由。**
- 全站强制登录会毁掉"随手记一个念头"的零摩擦体验，这是产品的核心。
- 匿名投稿用 `constraint ideas_guest_is_public check (author_id is not null or is_public)`
  保证访客只能发公开内容——匿名 ≠ 可以藏私密内容。
- 身份从服务端会话读取（`getUser()` 校验 JWT，而不是 `getSession()` 相信客户端
  cookie），旧实现把"我是谁"交给了可篡改的 localStorage。

**代价。** 匿名投稿无法事后认领；被作者删除后 `author_label` 快照仍保留在历史里。
这是有意的取舍：宁可留一个显示名，也不要让灵感流出现"未知用户"。

**验证。** `supabase/tests/rls.test.sql` §1–3；`api-routes.spec.ts` 的 guest 用例。

---

## ADR-002 — 向量检索放在数据库，不放在浏览器

**背景。** 旧代码把每条 embedding 全量拉到前端，在主线程算 O(n²) 余弦相似度。
仓库里那句注释说得对：*"In a real app with many ideas, this should be done
server-side via RPC"*。

**决策。** pgvector + **HNSW** 索引（`m=16, ef_construction=64`），检索走
`match_ideas` / `search_ideas` 两个 SQL 函数，`security invoker` 保证 RLS 照常生效。

**理由。**
- HNSW 而非 IVFFlat：不需要训练集，表从 0 行长到百万行时召回率稳定。
  IVFFlat 在数据量小时 `lists` 参数几乎无意义，数据量变化后又要重建。
- `security invoker` 是关键：如果用 `security definer`，向量索引会绕过 RLS，
  私密想法就能通过相似度检索泄漏。§5 的测试专门盯这一点。
- 余弦相似度在向量归一化后等价于点积，但 PostgreSQL 的 `<=>` 由 pgvector 实现
  并用索引，比任何 JS 循环都快几个数量级。

**代价。** 检索逻辑进了 SQL，改动需要迁移。可接受：它本来就是数据的属性，
不是应用的属性。

**验证。** `sql-functions.integration.spec.ts`（真实 pgvector，7 个用例），
`rls.test.sql` §5–6。

---

## ADR-003 — 端口 / 适配器，而不是直接在路由里写 Supabase

**决策。** 路由只依赖 `src/domain/ports.ts` 里的接口；Supabase 实现在
`src/lib/data/supabaseIdeaRepository.ts`，测试用 `inMemoryIdeaRepository.ts`，
在 `src/lib/services/container.ts` 装配。

**理由。**
- 让"安全模型"可以被**独立于数据库**地测试。in-memory 实现刻意重写了 RLS 规则
  （访客只能发公开、私密仅作者可见、非作者不可改删），所以契约测试在内存上通过
  是**关于行为**的证据，不是关于 mock 宽容度的证据。
- 换向量存储、换认证供应商时，改动收敛在 container 一个文件。

**代价。** 多了一层类型和文件。对于一个会被反复改的产品，这是正收益。

**验证。** `repository.contract.spec.ts` 用**同一组断言**跑两个实现。

---

## ADR-004 — 错误必须是一种形状

**背景。** 旧代码有三种错误约定：`{ error: string }`、裸 500、以及 `alert()`。
客户端无法区分"参数错了"和"服务挂了"。

**决策。** 所有错误收敛为 `AppError { code, message, issues? }`，`code` 是闭合枚举，
`errorResponse()` 是唯一出口，`withErrorHandling()` 包住每个路由，保证没有 rejection
能逃逸成未格式化的 500。

**理由。**
- 401 vs 403 有语义差异：401 = "登录后可以解决"；403 = "登录了也没用"。
  把它们混淆，前端就没法给出正确的引导。
- 不把堆栈、SQL、密钥片段泄漏给客户端——`console.error` 记录，客户端只看到
  `internal`。

**验证。** `api-routes.spec.ts` 对每个状态码都有断言。

---

## ADR-005 — embedding 是增强，不是前置条件

**决策。** 发帖时 embedding 失败（模型下载失败、超时）不会阻止保存。
想法以 `embedding = NULL` 入库，语义匹配时跳过它；检索命中时会临时现算。

**理由。** 模型的可用性不该决定产品能不能用。一次 90MB 的下载失败不该让用户
丢掉刚写下的念头。

**代价。** 库里可能出现无向量的行，`match_ideas` 里显式 `where embedding is not null`。
这是刻意的降级，不是遗漏。

**验证。** `embedder.spec.ts`（超时/失败路径）、`api-routes.spec.ts`。

---

## ADR-006 — 本地可复现的数据库，而不是"去云上连一个"

**决策。** `docker compose` 起 `pgvector/pgvector:pg17`，配一个最小的
`auth.uid()` 桩（读取 `request.jwt.claim.sub`，与 Supabase 实现一致），
`npm run db:migrate` 一键应用迁移并跑 RLS 断言。

**理由。** 安全声明必须是**可执行**的。一个 "私密想法别人读不到" 的论断，
如果不任何人 clone 下来敲一条命令都能验证，那它就只是文档里的一句话。

**代价。** 桩不是 Supabase，不能覆盖 Storage/Realtime。但本项目的安全面
（RLS + SQL 函数）完全可验证，这就够了。

**验证。** `sh scripts/db-migrate.sh` → `ALL RLS TESTS PASSED`。

---

## ADR-007 — 没有实时订阅（有意为之）

**背景。** 旧实现订阅 `postgres_changes`，每来一条新灵感就 `fetchIdeas()`
全量重拉。两人同时输入时，等于互相触发全表刷新。

**决策。** 移除订阅。本机的发布用乐观插入；跨用户一致性依赖下一次刷新。

**理由。** 在小团队场景（< 50 人），全量重拉的成本远高于它带来的新鲜感。
真要做实时，正确做法是增量追加 payload，而不是重拉——但那需要处理乱序、
删除、分页偏移，成本远大于收益。

**这是明确的技术债，记录在案。** 如果产品要做大，见 ADR-007 的后续项。

---

## 已知取舍（诚实清单）

| 项 | 现状 | 何时该还 |
|---|---|---|
| 无 Realtime | 刷新才见新内容 | 用户量上来 / 有协作需求 |
| `search_ideas` 用 `ilike` | 中文分词缺失，按子串匹配 | 接 pg_trgm 的词典或外部搜索 |
| 匿名投稿不可认领 | `author_id` 为 NULL | 若要做"登录后认领"需加 claim 流程 |
| Embedding 模型冷启动 | 首次请求 ~秒级 | 预热脚本或常驻 worker |
| 覆盖率的 supabase 适配层 | 靠集成测试，不计入单测覆盖 | 接入真实 Supabase 后补 |
