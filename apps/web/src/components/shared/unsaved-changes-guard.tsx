'use client';

import { useEffect } from 'react';

export const WORKSPACE_BEFORE_LOGOUT_EVENT = 'workspace-before-logout';

/**
 * 未保存草稿离开保护：
 * - 拦截浏览器关闭/刷新（beforeunload）；
 * - 拦截退出管理台事件（workspace-before-logout）。
 */
export function useUnsavedChangesGuard(
  dirty: boolean,
  message = '当前页面有尚未保存的更改，确定放弃并离开吗？',
): void {
  useEffect(() => {
    if (!dirty) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = message;
    };

    const handleBeforeLogout = (event: Event) => {
      if (!window.confirm(message)) {
        event.preventDefault();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener(WORKSPACE_BEFORE_LOGOUT_EVENT, handleBeforeLogout);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener(
        WORKSPACE_BEFORE_LOGOUT_EVENT,
        handleBeforeLogout,
      );
    };
  }, [dirty, message]);
}
