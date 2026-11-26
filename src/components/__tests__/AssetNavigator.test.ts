import { describe, expect, it, vi } from 'vitest';
import { flushPromises, shallowMount } from '@vue/test-utils';
import { nextTick } from 'vue';

// The equation editor package is not loadable in Vitest (extensionless ESM); AssetNavigator only needs its types.
vi.mock('@open-dcp/vue-equation-editor', () => ({ DcpEquationEditor: {} }));

import AssetNavigator from '../AssetNavigator.vue';
import LevelSelector from '../LevelSelector/LevelSelector.vue';
import AssetNavigatorSkeleton from '../AssetNavigatorSkeleton.vue';

type Deferred = { resolve: (names: string[]) => void; reject: (error: unknown) => void; signal?: AbortSignal };

/** Fake axios: every GET stays pending until the test resolves or rejects it. */
function createAxios() {
  const pending = new Map<string, Deferred>();
  const get = vi.fn((url: string, config?: { signal?: AbortSignal }) => new Promise((resolve, reject) => {
    const link = new URL(url, 'http://x').searchParams.get('link') ?? 'root';
    pending.set(link, {
      resolve: names => resolve({ data: { Data: names.map(name => ({ Name: name, Link: `${name}/level`, WebId: name })) } }),
      reject,
      signal: config?.signal
    });
  }));
  return { axios: { get } as any, pending: (link: string) => pending.get(link)! };
}

async function mountNavigator() {
  const { axios, pending } = createAxios();
  const wrapper = shallowMount(AssetNavigator, { props: { axiosInstance: axios, siteId: 1 } });
  pending('root').resolve(['A', 'B']);
  await flushPromises();
  return { wrapper, pending };
}

const levels = (wrapper: any) => wrapper.findAllComponents(LevelSelector);
const select = async (wrapper: any, index: number, value: string) => {
  levels(wrapper)[index].vm.$emit('select', { value, isDevice: false });
  await flushPromises();
};

describe('AssetNavigator request handling', () => {
  it('ignores a slower, superseded response instead of appending it as an extra level (#3)', async () => {
    const { wrapper, pending } = await mountNavigator();

    await select(wrapper, 0, 'A/level');
    await select(wrapper, 0, 'B/level');
    expect(pending('A/level').signal?.aborted).toBe(true);

    pending('B/level').resolve(['B1']);
    await flushPromises();
    pending('A/level').resolve(['A1']);
    await flushPromises();

    expect(levels(wrapper)).toHaveLength(2);
    expect(levels(wrapper)[1].props('options').map((o: any) => o.label)).toEqual(['B1']);
    expect(levels(wrapper)[1].props('isLoading')).toBe(false);
  });

  it('drops a pending response when its level is cleared', async () => {
    const { wrapper, pending } = await mountNavigator();

    await select(wrapper, 0, 'A/level');
    levels(wrapper)[0].vm.$emit('cleared');
    await flushPromises();
    pending('A/level').resolve(['A1']);
    await flushPromises();

    expect(levels(wrapper)).toHaveLength(1);
    expect(levels(wrapper)[0].props('isLoading')).toBe(false);
  });

  it('resets the loading state and emits error when a level request fails (#4)', async () => {
    const { wrapper, pending } = await mountNavigator();

    await select(wrapper, 0, 'A/level');
    expect(levels(wrapper)[0].props('isLoading')).toBe(true);

    const failure = new Error('network down');
    pending('A/level').reject(failure);
    await flushPromises();

    expect(wrapper.emitted('error')).toEqual([[failure]]);
    expect(levels(wrapper)[0].props('isLoading')).toBe(false);
    expect(levels(wrapper)).toHaveLength(1);
  });

  it('does not keep the skeleton forever when the initial request fails (#4)', async () => {
    const { axios, pending } = createAxios();
    const wrapper = shallowMount(AssetNavigator, { props: { axiosInstance: axios, siteId: 1 } });
    await nextTick();
    expect(wrapper.findComponent(AssetNavigatorSkeleton).exists()).toBe(true);

    pending('root').reject(new Error('unauthorized'));
    await flushPromises();

    expect(wrapper.findComponent(AssetNavigatorSkeleton).exists()).toBe(false);
    expect(wrapper.emitted('error')).toHaveLength(1);
  });

  it('does not report aborted requests as errors', async () => {
    const { wrapper, pending } = await mountNavigator();

    await select(wrapper, 0, 'A/level');
    await select(wrapper, 0, 'B/level');
    pending('A/level').reject(Object.assign(new Error('canceled'), { name: 'CanceledError' }));
    await flushPromises();

    expect(wrapper.emitted('error')).toBeUndefined();
  });
});
