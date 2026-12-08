---
title: "vLLM 如何实现 Prefill Context Parallel"
date: "2026-11-18T13:43:21+08:00"
draft: false
categories:
  - "学习笔记"
tags:
  - "深度学习"
  - "llm"
  - "vllm"
  - "并行计算"
---
岁暮天寒，书声自暖
<!-- more -->
# vLLM 如何实现 Prefill Context Parallel

长输入的 Prefill 可以交给多张 GPU 共同完成。但把 token 分出去，只是实现的起点：每张卡负责的 query 仍然可能访问其他卡产生的 KV，位置与缓存地址必须保持一致，模型末尾还要将分散的输出恢复到原请求的视图中。

本文沿着一条请求的数据流，解释 vLLM 怎样把这些步骤组织起来，并在关键位置对照源码。

> 源码基线为 vLLM **v0.33.0**，commit `4ba787ec9959e566d3b587a796dff07673324da5`。全文使用 Model Runner V2，固定 PCP-only（DCP=1）。前三章沿公共 dense MLA Prefill 路径展开，第四章以 DeepSeek V3.2 和 FlashMLA Sparse 为例。

## 1. 一次请求如何经过 PCP

Prefill Context Parallelism（PCP）的分工单位，是**本轮需要计算的 query token**。同一条请求的这些 token 被分配给多个 rank，每个 rank 计算自己负责的位置，最终共同完成这条请求的 Prefill。

> 本文固定 DCP=1：PCP 可以独立工作，DCP 是能够与它组合的另一种缓存分片机制，本篇不展开。

为了让后面的代码和图保持一致，我们使用同一个例子：一条包含 16 个 token 的请求，PCP=2，TP=PP=DP=1；首次处理，没有历史 KV，不开启投机解码和 CUDA Graph。

vLLM 将这 16 个 token 切成四段，按**前后配对**的方式分配：

| 片段 | 原始 token 位置 | 负责的 rank |
| ---- | --------------- | ----------- |
| A    | 0～3            | rank 0      |
| B    | 4～7            | rank 1      |
| C    | 8～11           | rank 1      |
| D    | 12～15          | rank 0      |

于是 rank 0 的本地输入是 **A+D**，rank 1 是 **B+C**。

下面这张图把输入切分、单层计算和模型末尾的输出恢复串在一起。

![vLLM PCP-only 执行总览：两卡切分输入，每层汇聚 KV 并计算本地 query，模型末尾恢复全局输出](/image/vLLM如何实现PrefillContextParallel_20261118_134321/01-pcp-overview.svg)

*图 1：16-token、PCP=2、DCP=1 的主干数据流。*

读这张图时，先抓住三个阶段：**输入按 token 分工；每层汇聚所需 KV，计算本地 query；模型末尾汇聚输出，恢复原序后采样。** 每一层都会交换这一层的 KV，各张卡继续计算自己负责的 token；等所有层计算完，再把各卡最终的 hidden states 汇聚起来，按原始 token 顺序排好，用于采样。

在这个 PCP-only 例子中，每张卡保有完整 KV 信息，分摊的是 token 计算。具体怎样组织本地输入、将 KV 写到正确地址，以及执行注意力和恢复输出，将在第 2、3 章结合代码展开。下面先从输入切分开始。

## 2. PCP 如何构造每卡输入

### 2.1 从 token 分块到本地布局

沿用前面的例子：本轮需要处理 16 个 token，两张卡分别负责哪些位置？PCPManager 先算出每张卡负责的片段，再按这些片段提取 token 和原始位置，组成各卡的输入。

切分规则在 [PCPManager._iter_rank_chunks()](../../vllm/vllm/v1/worker/gpu/pcp_manager.py) 中。设 PCP 大小为 N，它将本轮 query 切成 2N 个 chunk，每个 rank 取前后配对的两段。下面摘出 Prefill 切分分支的核心语句，省略其他请求类型的处理：

```python
num_chunks = 2 * self.pcp_world_size
chunk_size = (query_len + num_chunks - 1) // num_chunks
chunk_indices = (rank, num_chunks - 1 - rank)
```

`chunk_size` 使用**向上取整**。代入 N=2、query_len=16，得到四个长度为 4 的 chunk；rank 0 取 chunk 0、3，rank 1 取 chunk 1、2。循环随后计算每段的偏移和实际长度：

```python
chunk_offset = chunk_idx * chunk_size
chunk_len = min(chunk_size, query_len - chunk_offset)
if chunk_len <= 0:
    continue
yield global_batch_req_idx, chunk_offset, chunk_len
```

返回的三元组表示“本轮全局 batch 中的请求编号、该请求本轮 query 内的偏移、片段长度”。我们的请求编号为 0，于是得到：

| rank | 返回的片段描述            | 对应 token |
| ---- | ------------------------- | ---------- |
| 0    | `(0,0,4)`、`(0,12,4)` | A、D       |
| 1    | `(0,4,4)`、`(0,8,4)`  | B、C       |

到这里，我们只知道“每张卡负责哪几段”，还需要确定**每段从完整输入的哪里取，以及排在本卡输入的哪里**。`_get_rank_segments()` 就是在建立这两处位置的对应关系。

以 rank 0 的 D 段为例，之前的描述是 `(0,12,4)`：它属于第 0 条请求，从本轮 query 的偏移 12 开始，长度为 4。由于本例只有一条请求，D 在完整输入中就是下标 12～15。rank 0 的本地输入先放 A 的四个 token，再放 D，所以 D 应占本地数组的下标 4～7：

```text
完整输入：[A A A A | B B B B | C C C C | D D D D]
                                        ↓ 提取这四个
rank 0： [A A A A | D D D D]
                   ↑ 放在本地下标 4～7
```

代码用一个 `RankSegment` 对象保存这条对应关系。它是一个片段记录，包含三个字段；D 段对应的内容是：

```python
RankSegment(
    global_batch_req_idx=0,                 # 属于第 0 条请求
    global_batch_slice=slice(12, 16),       # 从完整输入下标 12～15 取
    rank_local_batch_slice=slice(4, 8),     # 排在本卡输入下标 4～7
)
```

**这一步只记下提取和排列规则，还没有复制 token 数据。** 对所有片段做同样处理，得到下表。表中使用 Python 切片记法，例如 `[0:4]` 对应数学区间 `[0,4)`，包含下标 0～3。

| rank / 片段 | 全局数组切片 | 本地数组切片 |
| ----------- | ------------ | ------------ |
| rank 0 / A  | `[0:4]`    | `[0:4]`    |
| rank 0 / D  | `[12:16]`  | `[4:8]`    |
| rank 1 / B  | `[4:8]`    | `[0:4]`    |
| rank 1 / C  | `[8:12]`   | `[4:8]`    |

本例只有一条请求，因此请求内偏移也就是全局数组下标；多请求时还需要加上该请求在打包数组中的起点。

`_build_batch_layout()` 再遍历各 rank 的 segments，建立 token 提取、有效缓存写入以及最终输出恢复所需的索引。对本轮输入而言，我们先看各 rank 的提取索引：

```text
rank 0：[0, 1, 2, 3, 12, 13, 14, 15]
rank 1：[4, 5, 6, 7,  8,  9, 10, 11]
```

这些是全局打包数组的行号。下一步，PCPManager 才会据此构造真正的本地输入。

### 2.2 按索引提取 token，保留原始位置

切分结果确定后，`partition_batch()` 用同一组索引提取 token 和它们的原始位置，组成本卡输入。下面保留核心操作，省略源码中的输出缓冲参数：

```python
# local_gather_idx 是本卡负责的 token 下标；rank 0 取 A+D：
# [0, 1, 2, 3, 12, 13, 14, 15]

# 从完整输入中提取本卡的 token
local_input_ids = torch.index_select(global_batch.input_ids, 0, local_gather_idx)
# 同步提取原始位置，保持 token 与 position 一一对应
local_positions = torch.index_select(global_batch.positions, 0, local_gather_idx)
```

rank 0 因而得到：

```text
本卡 token： [t0, t1, t2, t3, t12, t13, t14, t15]
本卡位置：   [ 0,  1,  2,  3,  12,  13,  14,  15]
```

**token 在本地连续存放，但保留原始 position。** 例如本地第 4 行仍是原请求位置 12 的 token；后面的计算和缓存寻址都要沿用这个位置。

![从全局 token 分块到各 rank 的本地 InputBatch：保留原始位置，建立片段边界与上下文长度](/image/vLLM如何实现PrefillContextParallel_20261118_134321/02-partition-local-batch.svg)

图 2：同一条请求在各 rank 上形成两个本地 segment。

* `query_start_loc` 记录本地各 segment 的 token 边界；
* `seq_lens` 则描述每段末尾所对应的上下文长度。

A、D 虽然在本地分成两段，仍属于同一条请求，访问的是这条请求的 KV Cache。

如果各卡拿到的 token 数不同，vLLM 会补齐到相同长度，便于后续通信。例如输入只有 15 个 token 时，rank 0 分到 7 个，rank 1 分到 8 个，因此 rank 0 需要补一行 padding。**填充行会被标为无效，不会写入有效 KV 缓存槽位。**

至此，各卡的输入已经准备好。下一章继续看本地 token 产生的 KV 如何汇聚，以及 query 如何利用缓存完成注意力计算。

## 3. PCP 如何执行注意力并恢复输出

第 2 章结束时，每张卡已经有了自己的 token、原始位置和请求映射。本章跟着数据进入模型，先看一层注意力里发生了什么，再放大每一步，最后看模型末尾如何恢复输出。

### 3.1 先看全貌：一层注意力的三步

下图展示一个注意力层的完整过程。先通读一遍，后面的小节会逐步放大其中的每个环节。

![一层注意力：各卡先交换 KV，再写入缓存，最后用本地 query 计算](/image/vLLM如何实现PrefillContextParallel_20261118_134321/03-layer-overview.svg)

*图 3：一层注意力的全貌。rank 0 负责 A+D，rank 1 负责 B+C；每一层都重复这三步。*

三步的输入、动作和输出如下：

| 步骤         | 做什么                          | 输入                     | 输出                                        |
| ------------ | ------------------------------- | ------------------------ | ------------------------------------------- |
| 第 1 步 汇聚 | 各卡交换自己 token 的 KV        | 本卡 8 个 token 的 KV    | 全部 16 个 token 的 KV，排列为 [A, D, B, C] |
| 第 2 步 写入 | 把收到的 KV 写入本卡 KV Cache   | 汇聚后的 KV 和写入地址   | 缓存里按位置存放的 A、B、C、D               |
| 第 3 步 计算 | 本卡 query 读取缓存，计算注意力 | 本卡 query 和缓存中的 KV | 本卡负责 token 的注意力输出                 |

有两点先记住。第一，**query 始终留在本卡**，只有 KV 在卡之间流动，因为 rank 0 的 D 段 query 需要 B、C 的 KV，而它们是 rank 1 算的。第二，**汇聚后的顺序是 [A, D, B, C]，与原顺序不同**，所以写入缓存时必须有一张地址表，说明每一行写到哪里。

由此引出三个问题，对应后面三节：

- KV 怎样到齐？（3.2）
- 每一行 KV 写到缓存的哪里？（3.3）
- 本地 query 到底算哪些 key？（3.4）

### 3.2 第 1 步：汇聚 KV

先看交换这一步。每个 rank 的输入是自己 8 个 token 的 KV，目标是让每个 rank 都拥有全部 16 个 token 的 KV。这正是集合通信里的 **all-gather**：每个参与者把自己的数据发给其他所有参与者，每个参与者再按 rank 编号把收到的数据拼接起来。

all-gather 不是 vLLM 自己实现的数据搬运。vLLM 只是调用 PCP 通信组的 `all_gather`，真正的传输由 GPU 通信库（通常是 NVIDIA 的 NCCL）完成，数据经 NVLink 或 PCIe 在显卡之间直接传递。[源码](../../vllm/vllm/v1/attention/ops/pcp.py)的核心只有几行，这里省略了分支判断：

```python
# tensors 是本卡 8 个 token 的缓存数据
# all_gather 之后，每张卡都得到全部 16 行
gathered_inputs = tuple(
    pcp_group.all_gather(tensor.contiguous(), dim=0)
    for tensor in tensors
)
```

结果是两张卡收到的都是 **[A, D | B, C]**：rank 0 的 A、D 在前，rank 1 的 B、C 在后。拼接顺序只取决于 rank 编号，与 token 在原请求中的位置无关。

此时一个问题自然出现：这 16 行要写进 KV Cache，D 排在第二行，却应该存到位置 12～15 对应的地方。写入前必须先弄清缓存是怎样组织的，这是下一节的内容。

### 3.3 第 2 步：写入缓存，先找到地址

这一节分四层讲：缓存怎么组织，块表怎么查，slot 怎么算，PCP 改了什么。前三层与 PCP 无关，是 vLLM 管理 KV Cache 的通用做法。

**第一层：缓存是一排固定大小的格子。** KV Cache 是启动时预先分配好的一大块显存，被切成许多大小相同的**物理块**，每个物理块存放固定数量的 token 的 KV，每个 token 占其中的一个**槽位（slot）**。slot 是整块缓存里从 0 开始的一维编号：物理块 `b` 的第 `k` 个槽位，编号是 `b × 块大小 + k`。

**第二层：块表告诉请求“我的块在哪”。** 一条请求的 token 按位置顺序划成**逻辑块**，位置 *0～块大小-1* 属于逻辑块 0，以此类推。**但物理块是从全局空闲块里按需分配的，不要求连续**，所以每条请求都有一张 **block table（块表）**，记录“第几个逻辑块存在哪个物理块”。块表只是一张查找表。

为了好算，本文把块大小设为 4。本例 16 个 token 正好是 4 个逻辑块，假设块表如下，物理块故意不按顺序：

![块表把逻辑块映射到物理块，再由物理块和块内偏移算出 slot](/image/vLLM如何实现PrefillContextParallel_20261118_134321/03b-block-table-slot.svg)

*图 4：块表与 slot 的关系。*

**第三层：slot 是“块表查询加块内偏移”的结果。** 位置 `p` 的 token，先算它属于哪个逻辑块，再查块表得到物理块，最后加上块内偏移：

```text
逻辑块号 = p ÷ 块大小（取整）
块内偏移 = p 除以块大小的余数
slot     = 块表[逻辑块号] × 块大小 + 块内偏移
```

以位置 13 为例：逻辑块 3，偏移 1，块表[3] = 51，slot = 51 × 4 + 1 = **205**。

一批 token 的 slot 依次列出来，就是 **slot_mapping**：一个数组，第 `i` 项表示“第 `i` 行 KV 要写到哪个 slot”。

这里的“一行”就是一个 token 的 KV 缓存数据。例如n：

| KV 数组行号 `i` | 这一行存放的数据 | `slot_mapping[i]` | 写入动作               |
| ----------------- | ---------------- | ------------------- | ---------------------- |
| 0                 | 位置 0 的 KV     | 192                 | 第 0 行 KV → slot 192 |
| 1                 | 位置 1 的 KV     | 193                 | 第 1 行 KV → slot 193 |
| 2                 | 位置 2 的 KV     | 194                 | 第 2 行 KV → slot 194 |
| 3                 | 位置 3 的 KV     | 195                 | 第 3 行 KV → slot 195 |
| 4                 | 位置 4 的 KV     | 200                 | 第 4 行 KV → slot 200 |

写入时，GPU 将第 `i` 行 KV 写到 `slot_mapping[i]` 指定的槽位，目标地址已经提前算好，不必再根据 token 位置查块表。没有 PCP 时，行顺序就是 token 顺序，没有pcp时，本例完整的 slot_mapping 为：

| 行顺序 | A        | B        | C        | D        |
| ------ | -------- | -------- | -------- | -------- |
| slot   | 192～195 | 200～203 | 196～199 | 204～207 |

**第四层：PCP 只改变了行顺序。** 汇聚后的行是 [A, D, B, C]，所以 slot_mapping 也要换成同样的顺序。对照如下：

|                     | 第 1 组  | 第 2 组  | 第 3 组  | 第 4 组  |
| ------------------- | -------- | -------- | -------- | -------- |
| 不使用 PCP 的行顺序 | A        | B        | C        | D        |
| 对应 slot_mapping   | 192～195 | 200～203 | 196～199 | 204～207 |
| 使用 PCP 的行顺序   | A        | D        | B        | C        |
| 对应 slot_mapping   | 192～195 | 204～207 | 200～203 | 196～199 |

数据行与 slot 逐行对应，所以 D 排在第二组，仍然写进自己的 204～207。写入完成后，KV缓存里的内容重新排列为[A,B,C,D]。之后读取缓存时，只按“请求位置，查块表，得到 slot”寻址，与汇聚顺序无关。

![汇聚后的行顺序与 slot_mapping 同序，写入后缓存按位置存放](/image/vLLM如何实现PrefillContextParallel_20261118_134321/03-kv-gather-cache-address.svg)

*图 5：数据按 [A, D, B, C] 汇聚，slot_mapping 按相同顺序排列。两张卡各写一份相同的缓存。*

汇聚缓冲是每张卡显存里的一块临时区域，用于接收 all-gather 的结果，没有单独的硬件。写入缓存相当于从这块临时区域复制进分页缓存，多了一次显存内的搬运，换来的是每张卡的缓存与不使用 PCP 时布局一致，后续读取逻辑不用改动。

至此，每张卡的缓存里都有了完整的 A、B、C、D。下一步是用本地 query 读取它们。

### 3.4 第 3 步：本地 query 计算注意力

缓存写好后，每张卡用自己的 query 读取缓存中的 KV。先看图，再逐步展开。这里沿公共 dense MLA 的 `forward_mha()` 路径讲。

![D 段 query 对前置缓存上下文与本片段分别计算注意力，再通过 LSE 合并](/image/vLLM如何实现PrefillContextParallel_20261118_134321/04-prefill-attention.svg)

*图 6：同一组 D 段 query 访问两个互不重叠的 key 范围。*

**先建立直觉：每个片段的 key 分成两段。** 以 D 段为例，它有位置 12～15 的四个 query。这些 query 要看的 key 是位置 0 到各自位置的所有 token，可以拆成两部分：

- **前置上下文**：位置 0～11，即 A+B+C，全部可见，不需要掩码。它们从本卡缓存读取，正是上一步刚写好的内容。
- **片段内部**：位置 12～15，即 D 自己，仍然要遵守因果约束，每个 query 只能看到不晚于自己的 key。

两部分各自计算注意力，再合并成最终结果。

下面保留对应的主要调用，省略精度转换、输出缓冲和形状处理。`q/k/v` 是本地片段的 query、key、value，`kv_cache` 是本卡分页缓存，`metadata` 描述片段边界和上下文范围：

```python
# 1. 片段内部：D 内部允许的 key
output_prefill = prefill_backend.run_prefill_new_tokens(
    q=q, k=k, v=v, return_softmax_lse=has_context,
)

if has_context:
    suffix_output, suffix_lse = output_prefill
    # 2. 前置上下文：从缓存读取，本例是 A+B+C
    context_output, context_lse = self._compute_prefill_context(
        q, kv_cache, metadata, k_scale,
    )
    # 3. 合并两个 key 范围的结果
    merge_attn_states(
        output=output,
        prefix_output=context_output, prefix_lse=context_lse,
        suffix_output=suffix_output, suffix_lse=suffix_lse,
    )
```

`has_context` 表示本批 Prefill 是否有前置上下文需要读取。缓存上下文较长时可能按工作区大小分块读取，整体仍遵循“各部分分别计算，再合并”。

**为什么不能把两份输出直接相加？** 注意力的 softmax 要在全部 key 上归一化，两次独立计算各用了自己的分母。因此每份计算除了输出，还要给出一个 **LSE（log-sum-exp）**，它记录这一范围内所有注意力分数的指数和取对数，用来恢复两部分在完整 softmax 中的权重。

对同一个 query、同一个 head，令前置上下文与片段内部的输出分别为 $O_c, O_s$，LSE 分别为 $L_c, L_s$，合并关系是：

$$
O = \frac{e^{L_c}}{e^{L_c}+e^{L_s}}\,O_c + \frac{e^{L_s}}{e^{L_c}+e^{L_s}}\,O_s
$$

直观地说，哪一部分的注意力分数总量更大，它的输出在结果中占的权重就更大。实际实现会处理数值稳定性。最终 rank 0 得到 A、D 的注意力输出，rank 1 得到 B、C 的注意力输出，然后继续后续计算和下一层。

### 3.5 模型末尾：汇聚 hidden states，恢复顺序后采样

前面三步在每一层都会重复。所有层结束后，各 rank 持有自己负责 token 的最终 hidden states，分工仍是 A+D、B+C。此时 Runner 在采样前调用 `restore_for_sampling()`，其中的 [`restore_hidden_states()`](../../vllm/vllm/v1/worker/gpu/pcp_manager.py) 完成两步：

```python
# 先按 rank 汇聚最终结果：[A, D | B, C]
gathered = get_pcp_group().all_gather(hidden_states, dim=0)
# 再按预先构造的索引恢复原序：[A, B, C, D]
return gathered[self._hidden_restore_idx]
```

`_hidden_restore_idx` 是第二章构造布局时准备的恢复索引。完整的对应关系如下图：

![最终 hidden states 按 rank 汇聚，再按索引恢复原始 token 顺序](/image/vLLM如何实现PrefillContextParallel_20261118_134321/05-output-restore.svg)

*图 7：`hᵢ` 表示原位置 i 的最终 hidden state。*

`restore_for_sampling()` 同时返回保留的全局 InputBatch，使恢复后的结果重新与原请求、采样位置对应。对于本文完整处理完 prompt 的单请求，取原位置 15 对应的最终状态计算所需 logits，再进行采样。

## 4. 稀疏注意力的 PCP：沿用了什么，改变了什么

第三章里，D 段的 query 要计算它能看到的所有 key。换成 DeepSeek V3.2 的稀疏注意力后，**先由索引器为每个 query 选出一组位置，再由主注意力读取这些位置的 KV**。我们继续用同一条 16-token 请求，跟着 rank 0 上位置 13 的 query 看这两步怎么接起来。

### 4.1 先看全貌：先选位置，再算注意力

![两张卡分别汇聚索引器 K 和主 MLA KV，再各自选出 top-k 位置并计算本地注意力](/image/vLLM如何实现PrefillContextParallel_20261118_134321/06-sparse-prefill-pcp.svg)

*图 8：稀疏注意力用到两份缓存。两份缓存各自汇聚本轮的数据，top-k 选出的结果交给本卡的主注意力。*

沿着图中任意一张卡看，左边的**索引器 K 缓存**给索引器打分用，右边的**主 MLA KV 缓存**给注意力计算用。同一个 token 在两份缓存中各有一份数据。索引器把高分 token 的**位置**交给主注意力，主注意力再用这些位置去读自己的缓存。

### 4.2 第 1 步：索引器从可见位置中选出 top-k

对于位置 13 的 query，**候选范围是位置 0～13**，位置 14、15 还不可见。假设索引器打分后选出位置 2、6、12。这里把 top-k 设为 3。

位置 6 属于 rank 1 的 B 段。rank 0 能给它打分，是因为 **rank 1 生成的索引器 K 已经通过 all-gather 到了 rank 0**。和第三章一样，汇聚后的行按 A、D、B、C 排列，写入时使用与这些行对齐的槽位。索引器随后从本卡缓存取出打分所需的 K，对本地 query 按各自的因果范围打分并选出 top-k。

在 [`sparse_attn_indexer()`](../../vllm/vllm/model_executor/layers/sparse_attn_indexer.py) 里，可以沿三个调用读这段流程。这里省略参数、工作区准备和分支，只展示关键操作。

```python
# 汇聚各 rank 为本轮 token 生成的索引器 K
k, slots = maybe_gather_indexer_k(...)
ops.indexer_k_quant_and_cache(k, indexer_cache, slots, ...)

# 对每个本地 query 的候选位置打分，再逐行选 top-k
logits = fp8_fp4_mqa_logits(...)
ops.top_k_per_row_prefill(logits, ...)
```

选出来的 2、6、12 是**原请求中的 token 位置**。下一步要用主缓存的块表给它们找地址。

### 4.3 第 2 步：把选中的位置换成主缓存槽位

![rank 0 上位置 13 的 query 选择位置 2、6、12，经主缓存块表换算为槽位 194、202、204，再读取对应 KV](/image/vLLM如何实现PrefillContextParallel_20261118_134321/07-sparse-topk-cache-read.svg)

*图 9：沿用 3.3 的教学块表，跟着一个 query 看 top-k 位置怎样变成主缓存的读取地址。*

| top-k 选中的位置 | 主缓存槽位 | 主注意力读到的 KV |
| ---------------- | ---------- | ----------------- |
| 2                | 194        | A 段位置 2        |
| 6                | 202        | B 段位置 6        |
| 12               | 204        | D 段位置 12       |

第三章用这套换算找**写入**地址。这里传入的是选中的位置，换算出来的是**读取**地址。索引器选完位置后，这层通过 `maybe_gather_mla_latent_cache_inputs()` 汇聚本轮的主 MLA KV 并写入本卡主缓存，然后调用稀疏后端计算。

在 [FlashMLA Sparse 的 `forward_mqa()`](../../vllm/vllm/v1/attention/backends/mla/flashmla_sparse.py) 中，本文跟踪的是常规 BF16 分页主缓存路径。它取出索引器写好的 top-k 位置，用 `triton_convert_req_index_to_global_index()` 查块表并换算成缓存行索引，再交给稀疏算子。这样，位置 13 的主注意力就只在选中的三项上计算。

### 4.4 从单层回到整个模型

![稠密和稀疏路径对照：位置 13 的局部计算不同，模型末尾沿用同样的输出恢复流程](/image/vLLM如何实现PrefillContextParallel_20261118_134321/08-attention-to-sampling.svg)

*图 10：上半部分对照位置 13 的注意力计算，下半部分展示两种路径共用的汇聚、恢复与采样。*

对位置 13 的 query，稠密路径分别计算前置上下文的位置 0～11 和 D 段内可见的位置 12、13，再用 LSE 合并。这里的稀疏分支直接在选出的 2、6、12 上计算注意力。

两种路径的 token 分工相同。每层结束时，rank 0 的注意力输出对应 A、D，rank 1 对应 B、C。所有层结束后，最终 hidden states 先汇聚为 A、D、B、C，再恢复为 A、B、C、D，取位置 15 对应的结果采样。

这里跟踪的是进入 `forward_mqa()` 的分支。实际 Prefill 还可能由 `_use_sparse_mha()` 分派到其他路径。
