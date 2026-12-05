# 测试文章：渲染器与视觉效果自检

一份**自检用**的文章素材：正文里的每一节标题就是一条检查项，覆盖本站正文能渲染的全部语法，以及会在视觉上出问题的边界情况。

## 怎么用

1. 后台新建文章，把下面「正文」一节整段复制到正文框（**不要**把本说明粘进去）。
2. 后台字段（不在正文里）：文章模式 `standard` / `tutorial` / `resource`；付费 `points_price` 与 `free_lines`（正文里带 `price` 的隐藏短代码会自动累加成全篇价格，除非这里显式填了）；封面、分类、标签、发布状态。
3. 需要替换成真实上传路径的占位：`/uploads/demo.cast`、`/uploads/demo.mp4`、`/uploads/cover.jpg`、`/uploads/robot.glb`、`/uploads/robot.webp`、`/uploads/shot.png`，引用卡片的 `/post/article-slug`（必须是**已公开**文章），`[store-item id=1]` 的商品 id。
4. **暗色与亮色各看一遍**（`theme` 只换 token，但图片、代码块、callout、徽章在两种模式下差异最明显）；若在测终端主题，正文里的 h1–h6 **不应**带 `❯` 引导线——引导线只加在列表页/归档页的区域标题上，这一条正是排除规则的验证点。
5. **这些语法本站未启用**，会原样显示，不是渲染 bug：`~~删除线~~`、`- [ ] 任务列表`、脚注 `[^1]`、数学公式 `$x$`、mermaid 图。裸 URL 也不会自动成链，请用 `[文字](url)` 或 `<https://…>`。
6. 视觉上重点盯这几处：软换行是否断行、超长 URL 是否溢出、宽表格能否横向滚动、代码块长行是否横向滚动且「复制」按钮可用、列表缩进层级、引用嵌套、callout 四种配色、正文标题是否误加引导线。

---

## 正文（从这里开始整段复制）

# 渲染器与视觉效果自检

每节标题就是一条检查项。表格式小节用「源码 ↔ 渲染结果」两列并排，可以直接对着看。

## 1. 标题层级

# 一级标题 H1
## 二级标题 H2
### 三级标题 H3
#### 四级标题 H4
##### 五级标题 H5
###### 六级标题 H6

下面两个是 Setext 写法（标题文字下一行用 `===` 或 `---`），渲染结果应与 H1/H2 一致：

Setext 一级标题
===

Setext 二级标题
---

标题里也可以有 **粗体**、`行内代码` 与 ==高亮==。

## 2. 行内样式

| 源码 | 渲染结果 |
| --- | --- |
| `**粗体**` | **粗体** |
| `*斜体*` | *斜体* |
| `__另一种粗体__` | __另一种粗体__ |
| `_另一种斜体_` | _另一种斜体_ |
| `` `行内代码` `` | `行内代码`，中文里的 `code` 混排 |
| `==高亮==` | ==高亮：文字必须保留、位置不能移动== |
| `[[Ctrl+C]]` | 按 [[Ctrl+C]] 复制 |
| `[% 45 %]` | 进度 [% 45 %] 完成（`value`/`max` 应保留） |
| `[!! p \| 徽章]` | [!! p | 徽章] |
| `[!! w \| 警告]` | [!! w | 警告] |
| `[!! e \| 失败]` | [!! e | 失败] |
| `[!! info \| 说明]` | [!! info | 说明] |
| `[链接](/)` | [链接](/) |
| `<https://example.com>` | <https://example.com> |
| `\*转义\*` | \*转义\*（应为字面星号） |
| `**粗 *斜* 体**` | **粗 *斜* 体**（嵌套） |
| `[**粗体链接**](/)` | [**粗体链接**](/) |

徽章可读名与短名等价（`badge-success`=`badge-p` 绿、`badge-warning`=`badge-w` 琥珀、`badge-danger`=`badge-e` 红、`badge-info` 跟随主题强调色）。

## 3. 换行与分段

软换行会渲染成断行（`<br />`），所以下面三行应各自独立成行：
第一行，
第二行，
第三行。

上面一段与这一段之间空了一行，所以是两个段落，段间距应大于行距。

行尾加两个空格是硬换行，视觉结果同上：  
这一行前面有两格空格。

## 4. 列表

无序列表：

- 第一项
- 第二项，这一项内容较长，用来观察换行后第二行是否与首行文字左对齐而不是顶到项目符号下方
- 第三项

有序列表（应从 3 开始）：

3. 从三开始
4. 接着四
5. 接着五

三层嵌套（每层缩进应清晰可辨）：

- 一层
    - 二层
        - 三层
    - 回到二层
- 回到一层

列表项里可以放引用、代码与多段：

1. 第一项带一段说明。
2. 第二项里有代码：

   ```bash
   ls -la /var/log
   ```

   以及引用：
   > 引用在列表项内部。

紧列表与松列表（间距应不同）：

- 紧列表 A
- 紧列表 B
- 紧列表 C

- 松列表 A，带一段说明

- 松列表 B，带一段说明

## 5. 表格

基本表格与三种对齐（表头下的 `:---`/`:---:`/`---:` 决定对齐）：

| 左对齐 | 居中 | 右对齐 |
| :--- | :---: | ---: |
| 短 | 中 | 1 |
| 较长的单元格内容会换行 | 居中内容 | 1234 |
| `行内代码` 与 **粗体** | ==高亮== | [链接](/) |

宽表格（10 列，检验是否横向滚动而不是撑破页面）：

| C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 | C9 | C10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| 一段较长的文本 | 另一段较长的文本 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |

## 6. 代码块

带语言的围栏（应高亮并有复制按钮）：

```javascript
// 三个信息级别是嵌套的
const LEVELS_CONTAINED_BY = { quick: [], basic: ['quick'], detailed: ['basic', 'quick'] };
```

```java
public record ThemeEntry(String id, String label, boolean builtin, boolean enabled) {}
```

```python
def render(blocks):
    return [b for b in blocks if b.enabled]
```

```yaml
windblog:
  node:
    role: PRIMARY
```

```bash
# 取消勾选「快速实现」应同时取消 basic 与 detailed
bash mvnw -Dtest=MarkdownHelperTest test
```

无语言的围栏：

```
纯文本代码块，不应有任何着色
```

缩进四空格也算代码块：

    缩进式代码块
    第二行

长行（检验代码块内是否横向滚动、不撑破布局）：

```text
这是一行非常长的代码内容用来检验横向滚动：aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
```

围栏内的 Markdown 与容器标记应当是**字面量**，不参与渲染：

```markdown
::: quick {title="这一行不应被解析"}
**这段不应加粗**
==这段不应高亮==
::: /quick
```

行内代码里的反引号：`` `code` `` 与 `` ```` ``` ````。

## 7. 引用与 Callout

普通引用：

> 普通引用块（`>` 开头，紧跟 `!`/`?`/`i` 才会变成 callout）。

嵌套引用：

> 外层引用
>
> > 内层引用，缩进层级应可辨
>
> 回到外层

引用里放列表与代码：

> 引用中的列表：
> - 一项
> - 二项
>
> 引用中的代码：
> ```bash
> echo "引用里的代码块"
> ```

四种 Callout（各只出现一次，标题标签分别是 INFO / WARNING / DANGER / QUESTION）：

>i 这是 info 提示块，带 INFO 标签与对应配色。

>! 这是 warning 警告块。

>!! 这是 danger 危险块，用于不可逆操作的提醒。

>? 这是 question 疑问块。

## 8. 分隔线

三个以上连字符或星号都可，上下间距应一致：

---

***

- - -

## 9. 图片

单图（需要替换成真实上传路径；宽图不应撑破正文栏）：

![截图占位](/uploads/shot.png)

带标题的图（悬停应显示 title）：

![带标题的截图](/uploads/shot.png "这里是 title 文字")

## 10. HTML 透传与安全

允许的内联 HTML 会保留（`span` 带 class）：

<span class="badge badge-p">手写 span 徽章</span> 与 <kbd>手写 kbd</kbd> 应正常显示。

按设计**应被剥掉**（页面上看不到任何效果，源码里也不应出现）：

<script>alert('script 应被移除')</script>

<style>body { display: none }</style>

<iframe src="https://example.com"></iframe>

<img src="/uploads/shot.png" onerror="alert(1)">

上面这些若无任何可见效果且不弹窗，即为正确。

## 11. 视觉压力测试

超长 URL 不应溢出正文栏：

https://example.com/a/very/long/path/that/keeps/going/and/going/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

行内超长 token：

这一段包含一个超长标识符 `windblog_very_long_identifier_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`，它应换行或横向滚动，不应溢出。

中文长段落（终端主题下是等宽字体，重新观察行宽与断行）：信息密度较高时，阅读节奏取决于行距、字距与段落间距三者的配合；这一段刻意写得长一些，用来确认在等宽字体下中文不会出现稀疏或拥挤，也用来确认标点不会顶到行首。再补一句，让这一段的长度超过一屏的一半。

混合 CJK / Latin / emoji：WindBlog 的终端主题使用 JetBrains Mono 与 CJK 回退字体，混排时 🎯 emoji、`inline code`、English words 应保持基线对齐、不出现锯齿。

连续分隔线与极短段落：

---

短。

---

## 12. 信息级别区块

::: quick {title="一分钟速览"}
一句话结论：「信息级别」与「内容分组」已合并为同一个「内容类型」维度，不再各自独立过滤。
::: /quick

::: basic {title="标准实现" group="基础"}
这一段属于分组「基础」：分组名不再单独过滤，而是显示在右侧标识线对应段的标签旁。
::: /basic

::: detailed {title="深入原理" group="进阶"}
这一段属于分组「进阶」，类型为 detailed。
::: /detailed

::: quick
### 这个区块没有 title 属性
大纲条目应显示上面这行标题文字，而不是区块正文原文。
::: /quick

::: basic
这一块没有 `title` 属性，内部也没有标题，大纲条目应显示为 `内容区块 #N`。
::: /basic

正文右侧始终有一条标识线，沿正文全长（随页面滚动）铺开：线本体是一条淡色基底，每个定制区块在自己文中的真实位置上覆盖一段类型色（快速=绿、基本=蓝、详细=紫，其它类型按名称哈希取色），段右侧标注类型名，滚动时当前段高亮。点击色段即隐藏/显示该类型；被关闭的类型在线上收成一小段空心刻度，刻度落在相邻色段之间的空隙里（不会与色段叠在一起），悬停刻度会提示「内容已折叠，点击展开」，点击即可恢复。正文保持紧凑，不留空白占位。侧栏「阅读偏好」面板只在文章里出现定制区块时才显示，其中只保留「全选」按钮，且取消全部类型后**正文必须仍然可见**。

## 13. 引用卡片

::: article
[测试文章的引用目标](/post/article-slug)

可选的介绍文字写在这里。
::: /article

引用卡片不参与信息级别筛选，也不应出现在级别列表里。

## 14. 嵌入组件

视频（需先上传 mp4）：

::: video {src="/uploads/demo.mp4", title="产品演示", poster="/uploads/cover.jpg", loop=true, muted=true}
[产品演示](/uploads/demo.mp4)
::: /video

3D 模型（支持 GLB / GLTF / OBJ / STL / 3MF）：

::: model-3d {src="/uploads/robot.glb", title="机械臂模型", poster="/uploads/robot.webp", height=520, autoRotate=true, cameraControls=true, wireframe=true, background="#111827"}
[机械臂模型](/uploads/robot.glb)
::: /model-3d

终端录制（需先上传 `.cast`）：

::: asciinema-player {src="/uploads/demo.cast", title="部署演示", idleTimeLimit=2, pauseOnMarkers=true, speed=1.5, markers="3.0:安装依赖;8.5:启动服务"}
[部署演示](/uploads/demo.cast)
::: /asciinema-player

## 15. 付费与隐藏短代码

未登录访客看到登录提示，已登录未购买看到解锁入口。

[hide-text price=5 show="隐藏的核心参数"]这一段购买后可见：核心参数是 `retry=3`、`timeout=15s`。[/hide-text]

[hide-attachment price=10 show="源码包"]购买后可下载：`windblog-src.zip`（附件占位，实际上传见后台附件设置）。[/hide-attachment]

[hide-image url="/uploads/shot.png"]

[attachment id="att-1"]

[store-item id=1]

## 16. 长内容（检验大纲滚动与目录定位）

### 第一段

信息密度较高时，侧栏大纲与目录需要能滚动。以下段落只用来撑高页面，观察大纲区域超出高度后是否出现滚动条，以及点击大纲条目是否正确跳转并高亮目标。

### 第二段

再写一段长度相近的内容，让页面高度足以让标题离开视口，这样点击大纲条目时才能观察到滚动与高亮定位是否符合预期。

### 第三段

用于确认页面底部、页脚状态栏（终端主题下的 `[/] 搜索` 状态行）与「回到顶部」在长文末尾仍然正常。

## 17. 检查清单

- [ ] 标题 h1–h6 与两种 Setext 形式层级正确、样式一致
- [ ] 行内样式表 17 行全部按预期渲染（尤其 `==高亮==` 文字未丢、`[[按键]]` 与徽章未跑到句首）
- [ ] 软换行断行、空行分段、段间距大于行距
- [ ] 列表缩进层级、起始序号、列表内代码与引用
- [ ] 表格三种对齐、宽表横向滚动
- [ ] 代码块五种语言着色、复制按钮、长行与围栏内字面量
- [ ] 引用与嵌套引用、四种 callout 配色
- [ ] 分隔线间距一致
- [ ] 图片宽度、title 悬停
- [ ] 手写 span/kbd 保留，script/style/iframe 被剥离且无弹窗
- [ ] 超长 URL 与长 token 未溢出
- [ ] 侧栏阅读偏好：级别 3 项、分组 2 项、大纲 5 条、取消全部后正文仍在
- [ ] 三种嵌入组件容器渲染正常（需真实文件）
- [ ] 付费短代码的锁定/解锁状态
- [ ] 暗色与亮色各过一遍
