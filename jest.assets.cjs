// Webpack emits URLs for the STEP worker and its local WASM assets.
// In Jest's CommonJS runtime the same modules load by their resolved paths.
module.exports = ({ types: t, template }) => ({
  visitor: {
    NewExpression(path) {
      const [asset, base] = path.node.arguments;
      if (!t.isIdentifier(path.node.callee, { name: 'URL' }) || !t.isStringLiteral(asset) ||
          !t.isMemberExpression(base, { computed: false }) || !t.isMetaProperty(base.object) ||
          base.object.meta.name !== 'import' || base.property.name !== 'url') return;
      path.replaceWith(template.expression.ast`({ href: require.resolve(${asset}) })`);
    },
  },
});
