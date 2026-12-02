# 杀手数独教室

一款为新手做的杀手数独（Killer Sudoku）：有分步教学、会解释原因的教练提示、实时推理日志，以及不会打断心流的容错操作。

**在线玩：<https://tingch-code.github.io/killer-sudoku/>**

## 开始玩

不用安装任何依赖，直接双击 `index.html`。如果想用本地服务器：

```bash
cd killer-sudoku
python3 -m http.server 8000
# 打开 http://localhost:8000
```

进度会自动保存在浏览器的 `localStorage` 中，换题、刷新都不会丢步。

## 操作

- 点选空格，再按数字键 `1–9` 或下方数字键盘填入。
- 方向键移动选择；`N` 或底部的「填数 / 笔记」开关切换输入模式。笔记模式下整张棋盘和数字键会变成笔记本般的暖杏色，数字只记成候选；`Backspace / Delete` 擦除，`⌘ / Ctrl + Z` 撤销。
- 手机或 iPad 横屏时，以及宽屏桌面上，数字键盘会自动移到棋盘右侧；棋盘按可用空间缩放，整盘和键盘都能在一屏内操作，不需要上下滑动。
- 点选任意格子时，当前笼子会出现红色实线轮廓；空格的底色更明显，便于分清笼内哪些格子还没填。
- 按 `H` 或点击「提示 / 分析下一步」，教练会给出**当前最容易发现的一个数字**，并解释推理过程。提示会自动高亮目标格、相关行/列/宫、笼子和候选数字。
- 填错时学习模式会温和拦下并写入日志，不会污染盘面；进度条旁的「次被拦」计数会记录这些尝试。
- 右侧「推理日志」记录每一步落子、提示理由、完成的小单元和撤销；「技巧手册」可随时翻看唯一候选、隐性唯一、笼内组合和 45 法则。
- 第一次打开会自动显示 2 分钟教学；之后可从顶部「玩法教学」重看。

## 题目

内置 5 道原创题：

| 难度 | 题目 | 起点数字 | 笼子 |
| --- | --- | ---: | ---: |
| 入门 | 晨光 | 22 | 33 |
| 入门 | 青苔 | 24 | 31 |
| 进阶 | 远山 | 12 | 25 |
| 进阶 | 潮汐 | 10 | 26 |
| 挑战 | 星图 | 4 | 25 |

每题都经过求解器验证为**唯一解**。初盘起点数字较多，是为了让刚接触杀手数独的玩家先熟悉笼子；高难度题目只保留极少起点。

## 教练提示是怎么工作的

提示完全基于当前盘面实时推导，按“最容易发现”的技术顺序扫描：

1. 唯一候选（naked single）
2. 行/列/宫里的隐性唯一（hidden single）
3. 笼子只剩一格时的减法，以及由和与不重复推出的笼内组合
4. 45 法则的内余 / 外余
5. 如果高难题在简单技巧下暂时没有落点，会明确标注「试探排除」，用候选数逐一排除并说明

每次提示都会同时写进日志。提示只显示数字和推理，不会自动落子；是否采纳由玩家选择。

## 部署

这是一个**纯静态前端**，没有后端或数据库；题目、提示逻辑和日志都在浏览器内运行，进度保存在 `localStorage` 中。因此可以直接部署到任意静态服务器。

### GitHub Pages

本仓库已发布在 <https://tingch-code.github.io/killer-sudoku/>。仓库根目录就是发布目录，`.nojekyll` 已准备好；在仓库的 **Settings → Pages** 中选择 `Deploy from a branch`、分支 `main`、目录 `/ (root)` 即可重新发布。

### Docker / 自有服务器

```bash
docker build -t killer-sudoku .
docker run --rm -p 8080:80 killer-sudoku
# 打开 http://localhost:8080
```

也可以直接把下面这些文件放到 Nginx 的静态目录：

```text
index.html  styles.css  app.js  engine.js  data.js
```

由于存档使用浏览器 `localStorage`，不同域名/端口之间不会共享进度。

## 项目结构

```text
index.html      页面结构
styles.css      视觉与响应式布局
app.js          游戏状态、日志、教学、存档与交互
engine.js       候选数 / 笼子组合 / 45 法则 / 提示引擎（无 DOM 依赖）
data.js         浏览器直接加载的题库数据
tools/
  generate.py   原创题目生成与唯一解校验
  puzzles.json  题库源数据（1-based 坐标）
  build_data.py 校验题库并生成 data.js
  check_hints.js 用提示引擎完整解一遍所有题目
```

## 开发与校验

```bash
python3 tools/build_data.py   # 校验唯一解并重新生成 data.js
node tools/check_hints.js     # 验证引擎能解开全部题目，且提示数字都正确
```

生成全新题目（可选，会覆盖 `tools/puzzles.json`）：

```bash
cd tools
python3 generate.py
cd ..
python3 tools/build_data.py
node tools/check_hints.js
```
