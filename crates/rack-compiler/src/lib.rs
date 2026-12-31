mod source_map;

use std::collections::{BTreeSet, HashSet};

use napi_derive::napi;
use oxc_allocator::Allocator;
use oxc_ast::ast::*;
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_semantic::{Scoping, SemanticBuilder};
use oxc_span::{GetSpan, SourceType, Span};
use oxc_syntax::{operator::UnaryOperator, symbol::SymbolId};

use source_map::{Edit, apply_edits};

#[napi(object)]
pub struct Binding {
    pub component: String,
    pub kind: String,
    pub dependencies: Vec<u32>,
    pub start: u32,
    pub end: u32,
}

#[napi(object)]
pub struct CompileResult {
    pub code: String,
    pub map: Option<serde_json::Value>,
    pub bindings: Vec<Binding>,
}

#[napi]
pub fn compile(source: String, filename: String) -> napi::Result<CompileResult> {
    let allocator = Allocator::default();
    let source_type = SourceType::from_path(&filename).unwrap_or(SourceType::tsx());
    let parsed = Parser::new(&allocator, &source, source_type).parse();
    if !parsed.diagnostics.is_empty() {
        let errors = parsed
            .diagnostics
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        return Err(napi::Error::from_reason(format!("{filename}: {errors}")));
    }

    let program = &parsed.program;
    let semantic = SemanticBuilder::new().build(program);
    let scoping = semantic.semantic.scoping();
    let (state_hooks, react_namespaces) = react_imports(program);
    let mut edits = Vec::new();
    let mut bindings = Vec::new();

    if !state_hooks.is_empty() || !react_namespaces.is_empty() {
        let mut names = Names::default();
        names.visit_program(program);
        let bind = names.fresh("__rack_bind");
        let optimized = names.fresh("__rack_optimized");
        let compiler = Compiler {
            source: &source,
            scoping,
            state_hooks,
            react_namespaces,
            bind: &bind,
            optimized: &optimized,
        };
        for statement in &program.body {
            compiler.statement(statement, &mut edits, &mut bindings);
        }

        if !edits.is_empty() {
            let import_offset = program
                .directives
                .last()
                .map(|directive| directive.span.end)
                .or_else(|| program.hashbang.as_ref().map(|hashbang| hashbang.span.end))
                .unwrap_or(u32::from(source.starts_with('\u{feff}')) * 3);
            edits.push(Edit {
                offset: import_offset,
                text: format!(
                    "\nimport {{ bind as {bind}, optimized as {optimized} }} from \"rack/internal\";\n"
                ),
            });
        }
    }

    if edits.is_empty() {
        return Ok(CompileResult {
            code: source,
            map: None,
            bindings,
        });
    }
    let (code, map) = apply_edits(&source, &filename, edits);
    Ok(CompileResult {
        code,
        map: Some(map),
        bindings,
    })
}

fn react_imports(program: &Program<'_>) -> (HashSet<SymbolId>, HashSet<SymbolId>) {
    let mut hooks = HashSet::new();
    let mut namespaces = HashSet::new();
    for statement in &program.body {
        let Statement::ImportDeclaration(import) = statement else {
            continue;
        };
        if import.import_kind == ImportOrExportKind::Type
            || !matches!(import.source.value.as_str(), Some("react" | "rack"))
        {
            continue;
        }
        for specifier in import.specifiers.iter().flatten() {
            match specifier {
                ImportDeclarationSpecifier::ImportSpecifier(specifier)
                    if specifier.import_kind == ImportOrExportKind::Value
                        && specifier.imported.name() == "useState" =>
                {
                    hooks.insert(specifier.local.symbol_id());
                }
                ImportDeclarationSpecifier::ImportNamespaceSpecifier(specifier) => {
                    namespaces.insert(specifier.local.symbol_id());
                }
                ImportDeclarationSpecifier::ImportDefaultSpecifier(specifier) => {
                    namespaces.insert(specifier.local.symbol_id());
                }
                _ => {}
            }
        }
    }
    (hooks, namespaces)
}

#[derive(Default)]
struct Names {
    used: HashSet<String>,
}

impl Names {
    fn fresh(&mut self, prefix: &str) -> String {
        let mut name = prefix.to_owned();
        while self.used.contains(&name) {
            name.push('_');
        }
        self.used.insert(name.clone());
        name
    }
}

impl<'a> Visit<'a> for Names {
    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        self.used.insert(identifier.name.to_string());
    }

    fn visit_binding_identifier(&mut self, identifier: &BindingIdentifier<'a>) {
        self.used.insert(identifier.name.to_string());
    }
}

struct Compiler<'a> {
    source: &'a str,
    scoping: &'a Scoping,
    state_hooks: HashSet<SymbolId>,
    react_namespaces: HashSet<SymbolId>,
    bind: &'a str,
    optimized: &'a str,
}

struct State<'a> {
    name: &'a str,
    symbol: SymbolId,
}

struct Derived<'a> {
    name: &'a str,
    symbol: SymbolId,
    initializer: &'a Expression<'a>,
    references: HashSet<SymbolId>,
}

struct Component<'a> {
    name: &'a str,
    states: Vec<State<'a>>,
    derived: Vec<Derived<'a>>,
}

#[derive(Clone, Copy)]
enum BindingKind {
    Text,
    Attribute,
    Event,
    Reserved,
}

impl BindingKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Attribute => "attribute",
            Self::Event => "event",
            Self::Reserved => unreachable!("reserved attributes cannot be bound"),
        }
    }
}

impl<'a> Compiler<'a> {
    fn statement(
        &self,
        statement: &'a Statement<'a>,
        edits: &mut Vec<Edit>,
        bindings: &mut Vec<Binding>,
    ) {
        match statement {
            Statement::FunctionDeclaration(function) => {
                self.function(function, None, edits, bindings);
            }
            Statement::VariableDeclaration(declaration) => {
                self.variable(declaration, edits, bindings);
            }
            Statement::ExportDeclaration(export) => match &export.declaration {
                Declaration::FunctionDeclaration(function) => {
                    self.function(function, None, edits, bindings);
                }
                Declaration::VariableDeclaration(declaration) => {
                    self.variable(declaration, edits, bindings);
                }
                _ => {}
            },
            Statement::ExportDefaultDeclaration(export) => match &export.declaration {
                ExportDefaultDeclarationKind::FunctionDeclaration(function) => {
                    self.function(function, Some("default"), edits, bindings);
                }
                ExportDefaultDeclarationKind::ArrowFunctionExpression(arrow) => {
                    self.arrow("default", arrow, edits, bindings);
                }
                _ => {}
            },
            _ => {}
        }
    }

    fn function(
        &self,
        function: &'a Function<'a>,
        fallback_name: Option<&'a str>,
        edits: &mut Vec<Edit>,
        bindings: &mut Vec<Binding>,
    ) {
        let name = function
            .id
            .as_ref()
            .map(|id| id.name.as_str())
            .or(fallback_name);
        if !function.r#async
            && !function.generator
            && function.this_param.is_none()
            && let (Some(name), Some(body)) = (name, &function.body)
        {
            self.component_body(name, &function.params, body, edits, bindings);
        }
    }

    fn variable(
        &self,
        declaration: &'a VariableDeclaration<'a>,
        edits: &mut Vec<Edit>,
        bindings: &mut Vec<Binding>,
    ) {
        if declaration.kind != VariableDeclarationKind::Const {
            return;
        }
        for declarator in &declaration.declarations {
            if let BindingPattern::BindingIdentifier(id) = &declarator.id
                && let Some(initializer) = &declarator.init
            {
                match initializer.get_inner_expression() {
                    Expression::ArrowFunctionExpression(arrow) => {
                        self.arrow(id.name.as_str(), arrow, edits, bindings);
                    }
                    Expression::FunctionExpression(function)
                        if !function.r#async
                            && !function.generator
                            && function.this_param.is_none() =>
                    {
                        if let Some(body) = &function.body {
                            self.component_body(
                                id.name.as_str(),
                                &function.params,
                                body,
                                edits,
                                bindings,
                            );
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    fn arrow(
        &self,
        name: &'a str,
        arrow: &'a ArrowFunctionExpression<'a>,
        edits: &mut Vec<Edit>,
        bindings: &mut Vec<Binding>,
    ) {
        if !arrow.r#async
            && let ArrowFunctionBody::FunctionBody(body) = &arrow.body
        {
            self.component_body(name, &arrow.params, body, edits, bindings);
        }
    }

    fn component_body(
        &self,
        name: &'a str,
        params: &FormalParameters<'a>,
        body: &'a FunctionBody<'a>,
        edits: &mut Vec<Edit>,
        bindings: &mut Vec<Binding>,
    ) {
        if name != "default" && !name.starts_with(char::is_uppercase) {
            return;
        }
        if params.items.iter().any(|parameter| {
            parameter.initializer.is_some()
                || !parameter.decorators.is_empty()
                || !plain_parameter(&parameter.pattern)
        }) {
            return;
        }

        let mut component = Component {
            name,
            states: Vec::new(),
            derived: Vec::new(),
        };
        let Some((Statement::ReturnStatement(return_statement), declarations)) =
            body.statements.split_last()
        else {
            return;
        };
        for statement in declarations {
            match statement {
                Statement::VariableDeclaration(declaration)
                    if declaration.kind == VariableDeclarationKind::Const =>
                {
                    for declarator in &declaration.declarations {
                        if self.declarator(declarator, &mut component).is_none() {
                            return;
                        }
                    }
                }
                Statement::EmptyStatement(_) => {}
                _ => return,
            }
        }

        if component.states.is_empty() {
            return;
        }
        let Some(returned) = &return_statement.argument else {
            return;
        };
        let mut local_edits = Vec::new();
        let mut local_bindings = Vec::new();
        let mut output = Output {
            compiler: self,
            component: &component,
            edits: &mut local_edits,
            bindings: &mut local_bindings,
        };
        if output.root(returned).is_none() || local_bindings.is_empty() {
            return;
        }
        let offset = return_statement.span.start;
        let previous = &self.source[..offset as usize];
        let line = previous
            .rsplit_once('\n')
            .map_or(previous, |(_, line)| line);
        let indentation = if line
            .chars()
            .all(|character| matches!(character, ' ' | '\t'))
        {
            line
        } else {
            ""
        };
        edits.push(Edit {
            offset,
            text: format!("{}();\n{indentation}", self.optimized),
        });
        edits.append(&mut local_edits);
        bindings.append(&mut local_bindings);
    }

    fn declarator(
        &self,
        declarator: &'a VariableDeclarator<'a>,
        component: &mut Component<'a>,
    ) -> Option<()> {
        let initializer = declarator.init.as_ref()?;
        if let Expression::CallExpression(call) = initializer.get_inner_expression()
            && self.is_state_hook(&call.callee)
            && !call.optional
            && call.arguments.len() <= 1
        {
            if let Some(argument) = call.arguments.first() {
                let expression = argument.as_expression()?;
                if !pure(expression, true) {
                    return None;
                }
            }
            let BindingPattern::ArrayPattern(pattern) = &declarator.id else {
                return None;
            };
            let [
                ArrayPatternElement::BindingIdentifier(state),
                ArrayPatternElement::BindingIdentifier(_),
            ] = pattern.elements.as_slice()
            else {
                return None;
            };
            if pattern.rest.is_some() {
                return None;
            }
            let symbol = state.symbol_id();
            if self
                .scoping
                .get_resolved_references(symbol)
                .any(|reference| reference.is_write())
            {
                return None;
            }
            component.states.push(State {
                name: state.name.as_str(),
                symbol,
            });
            return Some(());
        }
        let BindingPattern::BindingIdentifier(identifier) = &declarator.id else {
            return None;
        };
        if !pure(initializer, true) {
            return None;
        }
        let references = self.references(initializer)?;
        component.derived.push(Derived {
            name: identifier.name.as_str(),
            symbol: identifier.symbol_id(),
            initializer,
            references,
        });
        Some(())
    }

    fn is_state_hook(&self, callee: &Expression<'_>) -> bool {
        match callee.get_inner_expression() {
            Expression::Identifier(identifier) => {
                symbol(self.scoping, identifier).is_some_and(|id| self.state_hooks.contains(&id))
            }
            Expression::StaticMemberExpression(member)
                if !member.optional && member.property.name == "useState" =>
            {
                matches!(&member.object, Expression::Identifier(identifier)
                    if symbol(self.scoping, identifier)
                        .is_some_and(|id| self.react_namespaces.contains(&id)))
            }
            _ => false,
        }
    }

    fn references(&self, expression: &Expression<'a>) -> Option<HashSet<SymbolId>> {
        let mut collector = References {
            scoping: self.scoping,
            used: HashSet::new(),
            opaque: false,
        };
        collector.visit_expression(expression);
        (!collector.opaque).then_some(collector.used)
    }
}

fn plain_parameter(pattern: &BindingPattern<'_>) -> bool {
    match pattern {
        BindingPattern::BindingIdentifier(_) => true,
        BindingPattern::ObjectPattern(object) => object
            .properties
            .iter()
            .all(|property| !property.key.is_computed() && plain_parameter(&property.value)),
        _ => false,
    }
}

fn symbol(scoping: &Scoping, identifier: &IdentifierReference<'_>) -> Option<SymbolId> {
    scoping
        .get_reference(identifier.reference_id.get()?)
        .symbol_id()
}

struct References<'a> {
    scoping: &'a Scoping,
    used: HashSet<SymbolId>,
    opaque: bool,
}

impl<'a> Visit<'a> for References<'_> {
    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        if let Some(symbol) = symbol(self.scoping, identifier) {
            self.used.insert(symbol);
        }
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if matches!(call.callee.get_inner_expression(), Expression::Identifier(id) if id.name == "eval")
        {
            self.opaque = true;
        }
        walk::walk_call_expression(self, call);
    }
}

fn pure(expression: &Expression<'_>, allow_function: bool) -> bool {
    let check = |expression: &Expression<'_>| pure(expression, allow_function);
    match expression.get_inner_expression() {
        Expression::BooleanLiteral(_)
        | Expression::NullLiteral(_)
        | Expression::NumericLiteral(_)
        | Expression::BigIntLiteral(_)
        | Expression::StringLiteral(_)
        | Expression::Identifier(_) => true,
        Expression::ArrowFunctionExpression(_) | Expression::FunctionExpression(_) => {
            allow_function
        }
        Expression::TemplateLiteral(template) => template.expressions.iter().all(check),
        Expression::UnaryExpression(unary) => {
            unary.operator != UnaryOperator::Delete && check(&unary.argument)
        }
        Expression::BinaryExpression(binary) => check(&binary.left) && check(&binary.right),
        Expression::LogicalExpression(logical) => check(&logical.left) && check(&logical.right),
        Expression::ConditionalExpression(conditional) => {
            check(&conditional.test)
                && check(&conditional.consequent)
                && check(&conditional.alternate)
        }
        Expression::StaticMemberExpression(member) => check(&member.object),
        Expression::ComputedMemberExpression(member) => {
            check(&member.object) && check(&member.expression)
        }
        Expression::ObjectExpression(object) => object.properties.iter().all(|property| {
            matches!(property, ObjectPropertyKind::ObjectProperty(property)
                if (!property.key.is_computed() || property.key.as_expression().is_some_and(check))
                    && check(&property.value))
        }),
        _ => false,
    }
}

struct Output<'a, 'b> {
    compiler: &'b Compiler<'a>,
    component: &'b Component<'a>,
    edits: &'b mut Vec<Edit>,
    bindings: &'b mut Vec<Binding>,
}

impl<'a> Output<'a, '_> {
    fn root(&mut self, expression: &'a Expression<'a>) -> Option<()> {
        match expression.get_inner_expression() {
            Expression::JSXElement(element) => self.element(element),
            Expression::JSXFragment(fragment) => self.children(&fragment.children),
            _ => None,
        }
    }

    fn element(&mut self, element: &'a JSXElement<'a>) -> Option<()> {
        if !matches!(&element.opening_element.name, JSXElementName::Identifier(_)) {
            return None;
        }
        for attribute in &element.opening_element.attributes {
            let JSXAttributeItem::Attribute(attribute) = attribute else {
                return None;
            };
            let JSXAttributeName::Identifier(name) = &attribute.name else {
                return None;
            };
            let name = name.name.as_str();
            if matches!(name, "ref" | "children" | "dangerouslySetInnerHTML") {
                return None;
            }
            let Some(value) = &attribute.value else {
                continue;
            };
            match value {
                JSXAttributeValue::StringLiteral(_) => {}
                JSXAttributeValue::ExpressionContainer(container) => {
                    let expression = container.expression.as_expression()?;
                    let kind = match name {
                        "key" => BindingKind::Reserved,
                        name if name.as_bytes().get(2).is_some_and(u8::is_ascii_uppercase)
                            && name.starts_with("on") =>
                        {
                            BindingKind::Event
                        }
                        _ => BindingKind::Attribute,
                    };
                    self.expression(expression, kind)?;
                }
                _ => return None,
            }
        }
        self.children(&element.children)
    }

    fn children(&mut self, children: &'a [JSXChild<'a>]) -> Option<()> {
        for child in children {
            match child {
                JSXChild::Text(_) => {}
                JSXChild::Element(element) => self.element(element)?,
                JSXChild::Fragment(fragment) => self.children(&fragment.children)?,
                JSXChild::ExpressionContainer(container) => {
                    if let Some(expression) = container.expression.as_expression() {
                        match expression.get_inner_expression() {
                            Expression::JSXElement(_) | Expression::JSXFragment(_) => {
                                self.root(expression)?;
                            }
                            _ => self.expression(expression, BindingKind::Text)?,
                        }
                    }
                }
                JSXChild::Spread(_) => return None,
            }
        }
        Some(())
    }

    fn expression(&mut self, expression: &'a Expression<'a>, kind: BindingKind) -> Option<()> {
        if !pure(expression, matches!(kind, BindingKind::Event)) {
            return None;
        }
        let mut references = self.compiler.references(expression)?;
        let mut aliases = BTreeSet::new();
        loop {
            let mut expanded = false;
            for (index, derived) in self.component.derived.iter().enumerate() {
                if references.contains(&derived.symbol) && aliases.insert(index) {
                    references.extend(&derived.references);
                    expanded = true;
                }
            }
            if !expanded {
                break;
            }
        }
        if !matches!(kind, BindingKind::Event)
            && references
                .iter()
                .any(|symbol| self.compiler.scoping.symbol_is_mutated(*symbol))
        {
            return None;
        }
        let dependencies: Vec<u32> = self
            .component
            .states
            .iter()
            .enumerate()
            .filter(|(_, state)| references.contains(&state.symbol))
            .map(|(index, _)| index as u32)
            .collect();
        if dependencies.is_empty() {
            return Some(());
        }
        if matches!(kind, BindingKind::Reserved) {
            return None;
        }
        if matches!(kind, BindingKind::Text)
            && (matches!(
                expression.get_inner_expression(),
                Expression::ObjectExpression(_)
            ) || aliases.iter().any(|index| {
                let initializer = self.component.derived[*index]
                    .initializer
                    .get_inner_expression();
                matches!(
                    initializer,
                    Expression::ObjectExpression(_)
                        | Expression::ArrowFunctionExpression(_)
                        | Expression::FunctionExpression(_)
                )
            }))
        {
            return None;
        }

        let span = expression.span();
        let slots = dependencies
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(", ");
        let params = self
            .component
            .states
            .iter()
            .map(|state| state.name)
            .collect::<Vec<_>>()
            .join(", ");
        let mut prefix = format!("{}([{slots}], ({params}) => ", self.compiler.bind);
        let mut suffix = "))";
        if !aliases.is_empty() {
            prefix.push_str("{ ");
            for index in aliases {
                let derived = &self.component.derived[index];
                let Span { start, end, .. } = derived.initializer.span();
                let initializer = &self.compiler.source[start as usize..end as usize];
                prefix.push_str(&format!("const {} = ({}); ", derived.name, initializer));
            }
            prefix.push_str("return (");
            suffix = "); })";
        } else {
            prefix.push('(');
        }
        self.edits.push(Edit {
            offset: span.start,
            text: prefix,
        });
        self.edits.push(Edit {
            offset: span.end,
            text: suffix.to_owned(),
        });
        self.bindings.push(Binding {
            component: self.component.name.to_owned(),
            kind: kind.as_str().to_owned(),
            dependencies,
            start: span.start,
            end: span.end,
        });
        Some(())
    }
}
