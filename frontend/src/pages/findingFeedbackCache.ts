/** @description 反馈写入后的同源缓存失效范围；不改变执行或投递状态。 */
/** 首页、任务列表与任务详情均重新读取持久化反馈事实。 */
export const feedbackCacheKeys = ["jobs", "job-neighbors", "job", "review-feedback-summary", "review-effectiveness", "overview"];
