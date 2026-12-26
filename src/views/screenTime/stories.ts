import { clickStory, distance, duration, number, timeStory, travelMeters, type Scope, type Totals } from './model';

type Metric = 'seconds' | 'keys' | 'clicks' | 'scroll' | 'travel';
type Line = string | false;
type StoryData = Pick<Totals, Metric | 'bins' | 'apps' | 'overlap'>;

// 只在能凑出一整组、且组数仍容易想象时使用这类比喻。
function fits(n: number, size: number, limit = 1000) {
  return n >= size && n < size * limit;
}

function span(seconds: number) {
  return duration(seconds).replace(/ 分$/, ' 分钟');
}

function lengthText(units: number) {
  return distance(units).replace(' km', ' 公里').replace(' m', ' 米').replace(' cm', ' 厘米');
}

function when(label: string, daily: boolean) {
  if (daily) {
    const hour = parseInt(label, 10);
    return hour + ' 点到' + (hour === 23 ? '午夜' : ' ' + (hour + 1) + ' 点');
  }
  const [month, day] = label.split('-').map(Number);
  return month + ' 月 ' + day + ' 日';
}

// 所有句子只取当前视图的汇总。次数用来打比方，不推算实际字数、页数或操作意图。
export function storyLines(data: StoryData, scope: Scope) {
  const { seconds, keys, clicks, scroll, travel, bins, apps, overlap } = data;
  const daily = scope === 'day';
  const period = { day: '这一天', week: '这一周', month: '这个月' }[scope];
  const meters = travelMeters(travel);
  const full = (n: number, size: number) => number(Math.floor(n / size));
  const active = (field: Metric) => bins.filter(b => b[field] > 0);
  const peak = (field: Metric) => bins.reduce((best, b) => b[field] > best[field] ? b : best);
  const lit = active('seconds');
  const taps = active('keys');
  const dots = active('clicks');
  const rolls = active('scroll');
  const steps = active('travel');
  const unit = daily ? '个小时' : '天';
  const slot = (field: Metric) => when(peak(field).label, daily);

  const cards: Record<Metric, Line[]> = {
    seconds: [
      timeStory(seconds),
      fits(seconds, 240) && '排一张歌单，够听 ' + full(seconds, 240) + ' 首 4 分钟的歌',
      seconds >= 7200 && '够看完 ' + full(seconds, 7200) + ' 部两小时的电影',
      seconds >= 2700 && '换成 45 分钟一节的课，能上 ' + full(seconds, 2700) + ' 节',
      seconds >= 3600 && '把零散的时间接起来，分针能走完 ' + full(seconds, 3600) + ' 圈',
    ],
    keys: [
      '跟着秒针一下一下敲，能敲 ' + span(keys),
      fits(keys, 4) && '一声一拍，能敲完 ' + full(keys, 4) + ' 个四拍小节',
      fits(keys, 7) && '一键一音，够弹 ' + full(keys, 7) + ' 遍七声音阶',
      fits(keys, 88) && '钢琴上 88 个键，从头到尾够弹 ' + full(keys, 88) + ' 遍',
      taps.length > 1 && slot('keys') + '，键盘最热闹',
    ],
    clicks: [
      clickStory(clicks),
      fits(clicks, 7) && '点一下亮一颗星，够拼出 ' + full(clicks, 7) + ' 组北斗七星',
      clicks >= 361 && '点一下落一子，够摆满 ' + full(clicks, 361) + ' 张 19 路棋盘',
      clicks >= 24 && '一点一帧，按每秒 24 帧能放 ' + span(Math.floor(clicks / 24)),
      dots.length > 1 && slot('clicks') + '，鼠标点得最多',
    ],
    scroll: [
      scroll < 2_000 && '每次滚动留一道波纹，水面就有 ' + number(scroll) + ' 圈涟漪',
      fits(scroll, 24) && '一次添一行，能排满 ' + full(scroll, 24) + ' 页 24 行的稿纸',
      fits(scroll, 200, 100) && '假如一次翻一页，够翻完 ' + full(scroll, 200) + ' 本 200 页的书',
      scroll >= 100 && '每次放线 1 厘米，风筝线能放出 ' + full(scroll, 100) + ' 米',
      rolls.length > 1 && slot('scroll') + '，滚动最密集',
    ],
    travel: [
      meters < 30 && (meters < 0.297 ? '这段路还不到一张 A4 纸的长边' : '约合 ' + number(Math.round(meters / 0.297)) + ' 张 A4 纸首尾相接的长度'),
      fits(travel, 1920) && '按屏宽 1,920 算，够从左到右走 ' + full(travel, 1920) + ' 次',
      fits(meters, 25, 100) && '放进 25 米泳池，够游 ' + full(meters, 25) + ' 个单程',
      meters >= 400 && '换成 400 米跑道，约能绕 ' + number(Math.round(meters / 40) / 10) + ' 圈',
      steps.length > 1 && slot('travel') + '，光标走得最远',
    ],
  };

  const [app, appTime] = apps[0] ?? ['', 0];
  const visits = app ? bins.filter(b => b.apps[app] > 0) : [];
  const morning = daily ? bins.slice(0, 12).reduce((total, b) => total + b.seconds, 0) : 0;
  const evening = daily ? bins.slice(18).reduce((total, b) => total + b.seconds, 0) : 0;
  const both = bins.filter(b => b.keys && b.clicks).length;
  const notes = [
    appTime > 0 && period + '，' + app + ' 在屏幕上陪了你 ' + span(appTime) + '。',
    overlap > 0 && '有大约 ' + span(overlap) + '，屏幕和专注计时器一起走着。',
    keys >= 2 && '如果敲键声是雨声，' + period + '就有 ' + number(keys) + ' 滴雨落在窗上。',
    clicks > 0 && '点一下，亮一盏。沿着回家的小路，可以挂起 ' + number(clicks) + ' 盏灯。',
    fits(scroll, 4) && '每滚动一次就写下一行，便能凑成 ' + full(scroll, 4) + ' 首四行小诗。',

    daily && lit.length > 1 && '假如一天是 24 扇窗，屏幕的光就从其中 ' + lit.length + ' 扇透了出来。',
    !daily && lit.length > 0 && '给有屏幕记录的日子夹一枚书签，' + period + '一共夹了 ' + lit.length + ' 枚。',
    meters >= 1 && '把光标走过的路拉直，能牵出一根约 ' + lengthText(travel) + '长的线。',
    apps.length > 1 && '给每个应用调一种颜色，' + period + '的调色盘上就有 ' + apps.length + ' 种颜色。',
    taps.length > 1 && '敲键声散落在 ' + taps.length + ' ' + unit + '里，' + slot('keys') + '就响了 ' + number(peak('keys').keys) + ' 下。',

    daily && morning > 0 && seconds > morning && '以正午为界，屏幕时间分成了两段。午前 ' + span(morning) + '，午后 ' + span(seconds - morning) + '。',
    !daily && visits.length > 1 && period + '，有 ' + visits.length + ' 天都能在屏幕上遇见 ' + app + '。',
    clicks >= 256 && '把点击画成 16 × 16 的像素画，能画满 ' + full(clicks, 256) + ' 张' +
      (clicks % 256 ? '，下一张也亮了 ' + (clicks % 256) + ' 格。' : '，最后一格也刚好点亮。'),
    overlap >= 1500 && '把屏幕和专注重合的片刻攒起来，够装满 ' + full(overlap, 1500) + ' 个 25 分钟的专注时段。',
    rolls.length > 1 && '滚动的痕迹落在 ' + rolls.length + ' ' + unit + '里。' + slot('scroll') + '这一段，记下了 ' + number(peak('scroll').scroll) + ' 次。',

    daily && appTime > 0 && bins.slice(0, 12).some(b => b.apps[app]) && bins.slice(18).some(b => b.apps[app]) &&
      '上午和 ' + app + ' 打过照面，傍晚六点以后，屏幕上还有它的身影。',
    !daily && lit.length > 1 && '把有记录的日子摊开，平均每天有 ' + span(Math.round(seconds / lit.length)) + '留在屏幕前。',
    steps.length > 1 && travelMeters(peak('travel').travel) >= 0.01 && '光标走得最远的一段路，落在 ' + slot('travel') + '，约 ' + lengthText(peak('travel').travel) + '。',
    both > 0 && '键盘和鼠标像两件乐器。' + period + '，有 ' + both + ' ' + unit + '听得见两种声音。',
    seconds >= 60 && '用一粒沙记下屏幕前的一分钟，' + period + '就攒了 ' + full(seconds, 60) + ' 粒沙。',

    daily && evening > 0 && '傍晚六点以后，有 ' + span(evening) + '的屏幕时间落在夜色里。',
    !daily && lit.length > 1 && '翻到 ' + slot('seconds') + '那一页，屏幕时间有 ' + span(peak('seconds').seconds) + '，是' + period + '最长的一笔。',
    apps.length >= 2 && appTime + apps[1][1] > seconds / 2 && '如果把屏幕时间装订成册，' + app + ' 和 ' + apps[1][0] + ' 两章就占了半本多。',
    dots.length > 1 && '把每次点击标成一个小点，' + slot('clicks') + '这片最密，共有 ' + number(peak('clicks').clicks) + ' 个点。',
    keys >= 120 && '把敲键声录成一张唱片，按每分钟 120 拍来放，大约能听 ' + span(Math.floor(keys / 2)) + '。',
  ];
  return { cards, notes };
}

// 固定按周期起点轮换，跳过数据不足的句子。后台刷新不用重新抽签。
export function periodStories(data: StoryData, scope: Scope, start: string) {
  const [year, month] = start.split('-').map(Number);
  const day = Date.parse(start) / 86_400_000;
  const seed = scope === 'month' ? year * 12 + month : scope === 'week' ? Math.floor(day / 7) : day;
  const { cards, notes } = storyLines(data, scope);
  function rotate<T>(items: T[], by: number) {
    const i = by % items.length;
    return items.slice(i).concat(items.slice(0, i));
  }
  const pick = (key: Metric, offset: number) => !data[key] && key !== 'seconds'
    ? '' : rotate(cards[key], seed + offset).find(Boolean) || '';
  return {
    captions: {
      seconds: pick('seconds', 0), keys: pick('keys', 1), clicks: pick('clicks', 2),
      scroll: pick('scroll', 3), travel: pick('travel', 4),
    },
    notes: rotate(notes.map((text, id) => ({ text, id })), seed * 7).filter(note => note.text),
  };
}

export type Stories = ReturnType<typeof periodStories>;
