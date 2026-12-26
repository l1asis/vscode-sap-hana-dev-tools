import { h } from 'vue';
import { useData } from 'vitepress';
// Without the web font of the default theme: the site uses the fonts of the system.
import DefaultTheme from 'vitepress/theme-without-fonts';
import './style.css';

const NOTICE = 'https://github.com/l1asis/vscode-sap-hana-dev-tools/blob/main/TRADEMARKS.md';

const notice = () => h('footer', { class: 'legal-notice' }, [
  'An independent open-source project, not affiliated with, endorsed by, sponsored by, or supported by SAP SE. ',
  'Product names belong to their owners. ',
  h('a', { href: NOTICE, target: '_blank', rel: 'noreferrer' }, 'Trademark notice'),
]);

/** The default theme has no footer on pages with a sidebar, so the notice follows the content. */
export default {
  extends: DefaultTheme,
  Layout: {
    setup() {
      const { page } = useData();
      return () => h(DefaultTheme.Layout, null, {
        'doc-after': notice,
        'layout-bottom': () => (page.value.isNotFound ? notice() : null),
      });
    },
  },
};
