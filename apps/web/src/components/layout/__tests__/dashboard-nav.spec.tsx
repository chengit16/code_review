import { describe, expect, it } from 'vitest';
import { isSidebarItemActive } from '../dashboard-nav';

describe('isSidebarItemActive 侧边栏子路由归属', () => {
  it('将关联子路由正确归属到 8781 对应一级菜单', () => {
    expect(isSidebarItemActive('/', '/')).toBe(true);
    expect(isSidebarItemActive('/', '/overview')).toBe(true);
    expect(isSidebarItemActive('/jobs', '/jobs')).toBe(true);
    expect(isSidebarItemActive('/jobs', '/jobs/99')).toBe(true);
    expect(isSidebarItemActive('/jobs', '/findings')).toBe(true);
    expect(isSidebarItemActive('/jobs', '/issues')).toBe(true);
    expect(isSidebarItemActive('/jobs', '/premerge')).toBe(true);
    expect(isSidebarItemActive('/repositories', '/onboarding')).toBe(true);
    expect(isSidebarItemActive('/review-rules', '/review-rules')).toBe(true);
    expect(isSidebarItemActive('/agent', '/agent')).toBe(true);
    expect(isSidebarItemActive('/agent', '/agent-reviews')).toBe(true);
    expect(isSidebarItemActive('/agent', '/agent-schemes')).toBe(true);
    expect(isSidebarItemActive('/jobs', '/events')).toBe(true);
    expect(isSidebarItemActive('/operations', '/events')).toBe(false);
    expect(isSidebarItemActive('/operations', '/config-history')).toBe(true);
    expect(isSidebarItemActive('/settings', '/users')).toBe(true);
    expect(isSidebarItemActive('/jobs', '/repositories')).toBe(false);
  });
});
