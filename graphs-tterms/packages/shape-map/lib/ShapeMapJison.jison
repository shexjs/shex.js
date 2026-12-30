/*
  jison Equivalent of accompanying bnf, developed in
  http://www.w3.org/2005/01/yacker/uploads/ShapeMap
*/

%{
  /*
    ShapeMap parser in the Jison parser generator format.
  */

  const {unescapeText} = require("@shexjs/term");
  const ShapeMap = require("./ShapeMapSymbols");

  // Common namespaces and entities
  const XSD = 'http://www.w3.org/2001/XMLSchema#',
      XSD_INTEGER  = XSD + 'integer',
      XSD_DECIMAL  = XSD + 'decimal',
      XSD_FLOAT   = XSD + 'float',
      XSD_DOUBLE   = XSD + 'double',
      XSD_BOOLEAN  = XSD + 'boolean';

  const numericDatatypes = [
      XSD + "integer",
      XSD + "decimal",
      XSD + "float",
      XSD + "double",
      XSD + "string",
      XSD + "boolean",
      XSD + "dateTime",
      XSD + "nonPositiveInteger",
      XSD + "negativeInteger",
      XSD + "long",
      XSD + "int",
      XSD + "short",
      XSD + "byte",
      XSD + "nonNegativeInteger",
      XSD + "unsignedLong",
      XSD + "unsignedInt",
      XSD + "unsignedShort",
      XSD + "unsignedByte",
      XSD + "positiveInteger"
  ];

  const absoluteIRI = /^[a-z][a-z0-9+.-]*:/i;

  const numericFacets = ["mininclusive", "minexclusive",
                       "maxinclusive", "maxexclusive"];

  // Extends a base object with properties of other objects
  function extend (base) {
    if (!base) base = {};
    for (let i = 1, l = arguments.length, arg; i < l && (arg = arguments[i] || {}); i++)
      for (let name in arg)
        base[name] = arg[name];
    return base;
  }

  function obj() {
    const ret = {  };
    for (let i = 0; i < arguments.length; i+= 2) {
      ret[arguments[i]] = arguments[i+1];
    }
    return ret;
  }

  // Creates a literal with the given value and type
  function createLiteral(value, type) {
    return obj("@value", value, "@type", type );
  }

  // Regular expression and replacement strings to escape strings
  const stringEscapeReplacements = { '\\': '\\', "'": "'", '"': '"',
                                   't': '\t', 'b': '\b', 'n': '\n', 'r': '\r', 'f': '\f' },
      pnameEscapeReplacements = {
        '\\': '\\', "'": "'", '"': '"',
        'n': '\n', 'r': '\r', 't': '\t', 'f': '\f', 'b': '\b',
        '_': '_', '~': '~', '.': '.', '-': '-', '!': '!', '$': '$', '&': '&',
        '(': '(', ')': ')', '*': '*', '+': '+', ',': ',', ';': ';', '=': '=',
        '/': '/', '?': '?', '#': '#', '@': '@', '%': '%',
      };


  // Translates string escape codes in the string into their textual equivalent
  function unescapeString(string, trimLength) {
    string = string.substring(trimLength, string.length - trimLength);
    return obj("@value", unescapeText(string, stringEscapeReplacements));
  }

  function unescapeLangString(string, trimLength) {
    const at = string.lastIndexOf("@");
    const lang = string.substr(at);
    string = string.substr(0, at);
    const u = unescapeString(string, trimLength);
    return extend(u, obj("@language", lang.substr(1).toLowerCase()));
  }

  // Parse a prefix out of a PName or throw Error
  function parsePName (pname, meta, parserState) {
    const namePos = pname.indexOf(':');
    return meta.expandPrefix(pname.substr(0, namePos), parserState) + unescapeText(pname.substr(namePos + 1), pnameEscapeReplacements);
  }

  const EmptyObject = {  };
  const EmptyShape = { type: "Shape" };

%}

/* lexical grammar */
%lex

APPINFO_COLON           'appinfo:'
APPINFO_SPACE_COLON     'appinfo' [\u0020\u000A\u0009]+ ':'
STRING_LITERAL2_COLON   '"' ([^\u0022\u005C\u000A\u000D] | {ECHAR} | {UCHAR})* '"' [\u0020\u000A\u0009]* ':'

FOCUS                   [Ff][Oo][Cc][Uu][Ss]
START                   [Ss][Tt][Aa][Rr][Tt]
ATSTART                 "@"[Ss][Tt][Aa][Rr][Tt]
IT_SPARQL               [Ss][Pp][Aa][Rr][Qq][Ll]
EXTENSION_NAME          [A-Z][A-Z0-9_]+
// graphs in shape maps (shex.js doc/graphs-tterms.md): words, only where
// they stand alone, so that `graph:x` is still a prefixed name
WORD_END                [^A-Za-z0-9_:-]
IT_GRAPH                [Gg][Rr][Aa][Pp][Hh]
IT_DEFAULT              [Dd][Ee][Ff][Aa][Uu][Ll][Tt]
IT_CURRENT              [Cc][Uu][Rr][Rr][Ee][Nn][Tt]
IT_TERM                 [Tt][Ee][Rr][Mm]
IT_FRAGMENT             [Ff][Rr][Aa][Gg][Mm][Ee][Nn][Tt]
IT_NAMED                [Nn][Aa][Mm][Ee][Dd]
IT_ALL                  [Aa][Ll][Ll]
IT_UNION                [Uu][Nn][Ii][Oo][Nn]
IT_INTERSECT            [Ii][Nn][Tt][Ee][Rr][Ss][Ee][Cc][Tt]
IT_MINUS                [Mm][Ii][Nn][Uu][Ss]
LANGTAG                 "@"([A-Za-z])+(("-"([0-9A-Za-z])+))*
INTEGER                 ([+-])?([0-9])+
DECIMAL                 ([+-])?([0-9])*"."([0-9])+
EXPONENT                [Ee]([+-])?([0-9])+
DOUBLE                  ([+-])?((([0-9])+"."([0-9])*({EXPONENT}))|((".")?([0-9])+({EXPONENT})))
ECHAR                   "\\"[\"\'\\bfnrt]
PN_CHARS_BASE           [A-Z] | [a-z] | [\u00c0-\u00d6] | [\u00d8-\u00f6] | [\u00f8-\u02ff] | [\u0370-\u037d] | [\u037f-\u1fff] | [\u200c-\u200d] | [\u2070-\u218f] | [\u2c00-\u2fef] | [\u3001-\ud7ff] | [\uf900-\ufdcf] | [\ufdf0-\ufffd] | [\uD800-\uDB7F][\uDC00-\uDFFF] // UTF-16 surrogates for [\U00010000-\U000effff]
PN_CHARS_U              {PN_CHARS_BASE} | '_' | '_' /* !!! raise jison bug */
PN_CHARS                {PN_CHARS_U} | '-' | [0-9] | [\u00b7] | [\u0300-\u036f] | [\u203f-\u2040]
BLANK_NODE_LABEL        '_:' ({PN_CHARS_U} | [0-9]) (({PN_CHARS} | '.')* {PN_CHARS})?
PN_PREFIX               {PN_CHARS_BASE} (({PN_CHARS} | '.')* {PN_CHARS})?
PNAME_NS                {PN_PREFIX}? ':'
ATPNAME_NS              '@' {PNAME_NS}
HEX                     [0-9] | [A-F] | [a-f]
PERCENT                 '%' {HEX} {HEX}
UCHAR                   '\\u' {HEX} {HEX} {HEX} {HEX} | '\\U' {HEX} {HEX} {HEX} {HEX} {HEX} {HEX} {HEX} {HEX}

STRING_LITERAL1         "'" ([^\u0027\u005c\u000a\u000d] | {ECHAR} | {UCHAR})* "'" /* #x27=' #x5C=\ #xA=new line #xD=carriage return */
STRING_LITERAL2         '"' ([^\u0022\u005c\u000a\u000d] | {ECHAR} | {UCHAR})* '"' /* #x22=" #x5C=\ #xA=new line #xD=carriage return */
STRING_LITERAL_LONG1    "'''" (("'" | "''")? ([^\'\\] | {ECHAR} | {UCHAR}))* "'''"
//NON_TERMINATED_STRING_LITERAL_LONG1    "'''"
STRING_LITERAL_LONG2    '"""' (('"' | '""')? ([^\"\\] | {ECHAR} | {UCHAR}))* '"""'
//NON_TERMINATED_STRING_LITERAL_LONG2    '"""'

IRIREF                  '<' ([^\u0000-\u0020<>\"{}|^`\\] | {UCHAR})* '>' /* #x00=NULL #01-#x1F=control codes #x20=space */
//ATIRIREF              '@<' ([^\u0000-\u0020<>\"{}|^`\\] | {UCHAR})* '>' /* #x00=NULL #01-#x1F=control codes #x20=space */
PN_LOCAL_ESC            '\\' ('_' | '~' | '.' | '-' | '!' | '$' | '&' | "'" | '(' | ')' | '*' | '+' | ',' | ';' | '=' | '/' | '?' | '#' | '@' | '%')
PLX                     {PERCENT} | {PN_LOCAL_ESC}
PN_LOCAL                ({PN_CHARS_U} | ':' | [0-9] | {PLX}) ({PN_CHARS} | '.' | ':' | {PLX})*
PNAME_LN                {PNAME_NS} {PN_LOCAL}
ATPNAME_LN              '@' {PNAME_LN}
COMMENT                 '#' [^\u000a\u000d]* | "/*" ([^*] | '*' ([^/] | '\\/'))* "*/"

%%

\s+|{COMMENT} /**/
{APPINFO_SPACE_COLON}   return 'APPINFO_SPACE_COLON';
{STRING_LITERAL2_COLON} return 'STRING_LITERAL2_COLON';
{FOCUS}                 return 'IT_FOCUS';
{START}                 return 'START';
{ATSTART}               return 'ATSTART';
{IT_SPARQL}             return 'IT_SPARQL';
{IT_GRAPH}/{WORD_END}       return 'IT_GRAPH';
{IT_DEFAULT}/{WORD_END}     return 'IT_DEFAULT';
{IT_CURRENT}/{WORD_END}     return 'IT_CURRENT';
{IT_TERM}/{WORD_END}        return 'IT_TERM';
{IT_FRAGMENT}/{WORD_END}    return 'IT_FRAGMENT';
{IT_NAMED}/{WORD_END}       return 'IT_NAMED';
{IT_ALL}/{WORD_END}         return 'IT_ALL';
{IT_UNION}/{WORD_END}       return 'IT_UNION';
{IT_INTERSECT}/{WORD_END}   return 'IT_INTERSECT';
{IT_MINUS}/{WORD_END}       return 'IT_MINUS';
{EXTENSION_NAME}        return 'EXTENSION_NAME';

{ATPNAME_LN}            return 'ATPNAME_LN';
{ATPNAME_NS}            return 'ATPNAME_NS';
{LANGTAG}               return 'LANGTAG';
{PNAME_LN}              return 'PNAME_LN';
{APPINFO_COLON}         return 'APPINFO_COLON';
{PNAME_NS}              return 'PNAME_NS';
{DOUBLE}                return 'DOUBLE';
{DECIMAL}               return 'DECIMAL';
{INTEGER}               return 'INTEGER';
{IRIREF}                return 'IRIREF';
{BLANK_NODE_LABEL}      return 'BLANK_NODE_LABEL';

{STRING_LITERAL_LONG1}  return 'STRING_LITERAL_LONG1';
{STRING_LITERAL_LONG2}  return 'STRING_LITERAL_LONG2';
{STRING_LITERAL1}       return 'STRING_LITERAL1';
{STRING_LITERAL2}       return 'STRING_LITERAL2';

"a"                     return 'IT_a';
","                     return 'GT_COMMA';
"{"                     return 'GT_LCURLEY';
"}"                     return 'GT_RCURLEY';
"@"                     return 'GT_AT';
"!"                     return 'GT_NOT';
"?"                     return 'GT_OPT';
"/"                     return 'GT_DIVIDE';
"$"                     return 'GT_DOLLAR';
"["                     return 'GT_LBRACKET';
"]"                     return 'GT_RBRACKET';
"^^"                    return 'GT_DTYPE';
"("                     return 'GT_LPAREN';
")"                     return 'GT_RPAREN';
"."                     return 'GT_DOT';
"~"                     return 'GT_TILDE';
"-"                     return 'GT_MINUS';
"_"                     return 'IT__';
"true"                  return 'IT_true';
"false"                 return 'IT_false';
"null"                  return 'IT_null';
<<EOF>>                 return 'EOF';
[a-zA-Z0-9_-]+          return 'unexpected word "'+yytext+'"';
.                       return 'invalid character '+yytext;

/lex

/* operator associations and precedence */

%start shapeMap

%% /* language grammar */

shapeMap:
      EOF	{
          return yy.locate([])
        }
    | pair _Q_O_QGT_COMMA_E_S_Qpair_E_C_E_Star _QGT_COMMA_E_Opt	EOF {
          return yy.locate([$1].concat($2))
        }
    ;

_O_QGT_COMMA_E_S_Qpair_E_C:
      GT_COMMA pair	-> $2
    ;

_Q_O_QGT_COMMA_E_S_Qpair_E_C_E_Star:
      	-> [  ]
    | _Q_O_QGT_COMMA_E_S_Qpair_E_C_E_Star _O_QGT_COMMA_E_S_Qpair_E_C	-> $1.concat($2)
    ;

_QGT_COMMA_E_Opt:
      	
    | GT_COMMA	
    ;

// Where each pair was written (yy.locations, an editor's to read): the
// node and the shape side record themselves as they reduce, so a pair is
// located by its parts rather than by its own @$, which ts-jison stretches
// to the lookahead when the trailing optionals are empty.
pair:
      _QgraphSelector_E_Opt nodeSelector statusAndShape _Qreason_E_Opt _QjsonAttributes_E_Opt	{
        $$ = extend($1, { node: $2 }, $3, $4, $5);
        yy.addLocation();
      }
    ;

// Which graph(s) of the dataset to validate the pair in (shex.js
// doc/graphs-tterms.md): ( ... ) makes one graph from several, [ ... ]
// validates each graph alone.
_QgraphSelector_E_Opt:
      	-> {  }
    | IT_GRAPH graphExpr	-> { graph: $2 }
    | IT_GRAPH graphSet	-> { graph: $2 }
    ;

graphExpr:
      nodeIri
    | BLANK_NODE_LABEL
    | IT_DEFAULT	-> { type: "GraphDefault" }
    | IT_CURRENT	-> { type: "GraphCurrent" }
    | IT_TERM	-> { type: "GraphTerm" }
    | IT_FRAGMENT	-> { type: "GraphFragment" }
    | IT_NAMED	-> { type: "GraphNamed" }
    | IT_ALL	-> { type: "GraphAll" }
    | GT_LPAREN graphCombination GT_RPAREN	-> $2
    ;

graphCombination:
      graphExpr
    | graphExpr _QgraphUnion_E_Plus	-> { type: "GraphUnion", graphs: [$1].concat($2) }
    | graphExpr _QgraphIntersect_E_Plus	-> { type: "GraphIntersection", graphs: [$1].concat($2) }
    | graphExpr IT_MINUS graphExpr	-> { type: "GraphDifference", graphs: [$1, $3] }
    ;

_QgraphUnion_E_Plus:
      IT_UNION graphExpr	-> [$2]
    | _QgraphUnion_E_Plus IT_UNION graphExpr	-> $1.concat([$3])
    ;

_QgraphIntersect_E_Plus:
      IT_INTERSECT graphExpr	-> [$2]
    | _QgraphIntersect_E_Plus IT_INTERSECT graphExpr	-> $1.concat([$3])
    ;

// a value set of graph names, in ShExC's notation: IRIs, stems, "." for
// every named graph, "-" exclusions, and DEFAULT for the default graph
graphSet:
      GT_LBRACKET _QgraphSetValue_E_Star GT_RBRACKET	{
        $$ = { type: "GraphSet", values: $2.filter(v => v !== "DEFAULT") };
        if ($2.indexOf("DEFAULT") !== -1)
          $$["default"] = true;
      }
    ;

_QgraphSetValue_E_Star:
      	-> [  ]
    | _QgraphSetValue_E_Star graphSetValue	-> $1.concat([$2])
    ;

graphSetValue:
      IT_DEFAULT	-> "DEFAULT"
    | nodeIri
    | nodeIri GT_TILDE _QgraphExclusion_E_Star	-> extend({ type: $3.length ? "IriStemRange" : "IriStem", stem: $1 }, $3.length ? { exclusions: $3 } : {})
    | GT_DOT _QgraphExclusion_E_Star	-> extend({ type: "IriStemRange", stem: { type: "Wildcard" } }, $2.length ? { exclusions: $2 } : {})
    ;

_QgraphExclusion_E_Star:
      	-> [  ]
    | _QgraphExclusion_E_Star graphExclusion	-> $1.concat([$2])
    ;

graphExclusion:
      GT_MINUS nodeIri	-> $2
    | GT_MINUS nodeIri GT_TILDE	-> { type: "IriStem", stem: $2 }
    ;

_Qreason_E_Opt:
      	-> {  }
    | reason	
    ;

_QjsonAttributes_E_Opt:
      	-> {  }
    | jsonAttributes	
    ;

statusAndShape:
      GT_AT _Qstatus_E_Opt shapeSelector	{ $$ = extend({ shape: $3 }, $2); yy.shapeLoc = this._$; }
    | ATSTART	{ $$ = { shape: ShapeMap.Start, status: 'conformant' }; yy.shapeLoc = this._$; } // fused @-forms default like _Qstatus_E_Opt
    | ATPNAME_NS	{
        $1 = $1.substr(1, $1.length-1);
        $$ = { shape: yy.schemaMeta.expandPrefix($1.substr(0, $1.length - 1), yy), status: 'conformant' };
        yy.shapeLoc = this._$;
      }
    | ATPNAME_LN	{
        $1 = $1.substr(1, $1.length-1);
        const namePos = $1.indexOf(':');
        $$ = { shape: yy.schemaMeta.expandPrefix($1.substr(0, namePos), yy) + $1.substr(namePos + 1), status: 'conformant' };
        yy.shapeLoc = this._$;
      }
    ;

_Qstatus_E_Opt:
      	-> { status: 'conformant' } // defaults to conformant
    | status	-> { status: $1 }
    ;

nodeSelector:
      objectTerm	{ $$ = $1; yy.nodeLoc = this._$; }
    | triplePattern	{ $$ = $1; yy.nodeLoc = this._$; }
//     | _O_QIT_SPARQL_E_Or_QnodeIri_E_C string	-> { type: "Extension", language: $1, lexical: $2["@value"] }
    | IT_SPARQL string	{ $$ = { type: "Extension", language: "http://www.w3.org/ns/shex#Extensions-sparql", lexical: $2["@value"] }; yy.nodeLoc = this._$; }
    /* Any bare NAME before a string is an extension, named the way SPARQL is:
       the resolver that knows what to do with it belongs to the data source,
       not to this grammar. */
    | EXTENSION_NAME string	{ $$ = { type: "Extension", language: "http://www.w3.org/ns/shex#Extensions-" + $1.toLowerCase(), lexical: $2["@value"] }; yy.nodeLoc = this._$; }
    | nodeIri string	{ $$ = { type: "Extension", language: $1, lexical: $2["@value"] }; yy.nodeLoc = this._$; }
    ;

// _O_QIT_SPARQL_E_Or_QnodeIri_E_C:
//       IT_SPARQL	-> "http://www.w3.org/ns/shex#Extensions-sparql"
//     | nodeIri	
//     ;

shapeSelector:
      shapeIri	
    | START	-> ShapeMap.Start
    ;

subjectTerm:
      nodeIri	
    | BLANK_NODE_LABEL	
    ;

objectTerm:
      subjectTerm	
    | literal	
    ;

triplePattern:
      GT_LCURLEY IT_FOCUS nodePredicate _O_QobjectTerm_E_Or_QIT___E_C GT_RCURLEY	-> { type: "TriplePattern", subject: ShapeMap.Focus, predicate: $3, object: $4 }
    | GT_LCURLEY _O_QsubjectTerm_E_Or_QIT___E_C nodePredicate IT_FOCUS GT_RCURLEY	-> { type: "TriplePattern", subject: $2, predicate: $3, object: ShapeMap.Focus }
    ;

_O_QobjectTerm_E_Or_QIT___E_C:
      objectTerm	
    | IT__	-> null
    ;

_O_QsubjectTerm_E_Or_QIT___E_C:
      subjectTerm	
    | IT__	-> null
    ;

status:
      GT_NOT	-> 'nonconformant'
    | GT_OPT	-> 'unknown'
    ;

reason:
      GT_DIVIDE string	{ $$ = { reason: $2 }; yy.reasonLoc = this._$; }
    ;

jsonAttributes:
      GT_DOLLAR _O_QAPPINFO_COLON_E_Or_QAPPINFO_SPACE_COLON_E_C jsonValue	{ $$ = { appinfo: $3 }; yy.jsonLoc = this._$; }
    ;

_O_QAPPINFO_COLON_E_Or_QAPPINFO_SPACE_COLON_E_C:
      APPINFO_COLON	
    | APPINFO_SPACE_COLON	
    ;

jsonValue:
      IT_false	-> false
    | IT_null	-> null
    | IT_true	-> true
    | jsonObject	
    | jsonArray	
    | INTEGER	-> parseFloat($1)
    | DECIMAL	-> parseFloat($1)
    | DOUBLE	-> parseFloat($1)
    | STRING_LITERAL2	-> unescapeString($1, 1)["@value"]
    ;

jsonObject:
      GT_LCURLEY _Q_O_QjsonMember_E_S_QGT_COMMA_E_S_QjsonMember_E_Star_C_E_Opt GT_RCURLEY	-> $2
    ;

_O_QGT_COMMA_E_S_QjsonMember_E_C:
      GT_COMMA jsonMember	-> $2
    ;

_Q_O_QGT_COMMA_E_S_QjsonMember_E_C_E_Star:
      	-> {  }
    | _Q_O_QGT_COMMA_E_S_QjsonMember_E_C_E_Star _O_QGT_COMMA_E_S_QjsonMember_E_C	-> extend($1, $2)
    ;

_O_QjsonMember_E_S_QGT_COMMA_E_S_QjsonMember_E_Star_C:
      jsonMember _Q_O_QGT_COMMA_E_S_QjsonMember_E_C_E_Star	-> extend($1, $2)
    ;

_Q_O_QjsonMember_E_S_QGT_COMMA_E_S_QjsonMember_E_Star_C_E_Opt:
      	-> {  }
    | _O_QjsonMember_E_S_QGT_COMMA_E_S_QjsonMember_E_Star_C	
    ;

jsonMember:
      STRING_LITERAL2_COLON jsonValue	{
        $$ = {  };
        const t = $1.substr(0, $1.length - 1).trim(); // remove trailing ':' and spaces
        $$[unescapeString(t, 1)["@value"]] = $2;
      }
    ;

jsonArray:
      GT_LBRACKET _Q_O_QjsonValue_E_S_QGT_COMMA_E_S_QjsonValue_E_Star_C_E_Opt GT_RBRACKET	-> $2
    ;

_O_QGT_COMMA_E_S_QjsonValue_E_C:
      GT_COMMA jsonValue	-> $2
    ;

_Q_O_QGT_COMMA_E_S_QjsonValue_E_C_E_Star:
      	-> [  ]
    | _Q_O_QGT_COMMA_E_S_QjsonValue_E_C_E_Star _O_QGT_COMMA_E_S_QjsonValue_E_C	-> $1.concat($2)
    ;

_O_QjsonValue_E_S_QGT_COMMA_E_S_QjsonValue_E_Star_C:
      jsonValue _Q_O_QGT_COMMA_E_S_QjsonValue_E_C_E_Star	-> [$1].concat($2)
    ;

_Q_O_QjsonValue_E_S_QGT_COMMA_E_S_QjsonValue_E_Star_C_E_Opt:
      	-> [  ]
    | _O_QjsonValue_E_S_QGT_COMMA_E_S_QjsonValue_E_Star_C	
    ;

literal:
      rdfLiteral	
    | numericLiteral	
    | booleanLiteral	
    ;

numericLiteral:
      INTEGER	-> createLiteral($1, XSD_INTEGER)
    | DECIMAL	-> createLiteral($1, XSD_DECIMAL)
    | DOUBLE	-> createLiteral($1, XSD_DOUBLE)
    ;

rdfLiteral:
      string _Q_O_QLANGTAG_E_Or_QGT_DTYPE_E_S_QnodeIri_E_C_E_Opt	-> extend($1, $2)
    ;

_O_QLANGTAG_E_Or_QGT_DTYPE_E_S_QnodeIri_E_C:
      LANGTAG	-> obj("@language", $1.substr(1).toLowerCase())
    | GT_DTYPE nodeIri	-> obj("@type", $2)
    ;

_Q_O_QLANGTAG_E_Or_QGT_DTYPE_E_S_QnodeIri_E_C_E_Opt:
      	-> {  }
    | _O_QLANGTAG_E_Or_QGT_DTYPE_E_S_QnodeIri_E_C	
    ;

booleanLiteral:
      IT_true	-> createLiteral("true", XSD_BOOLEAN)
    | IT_false	-> createLiteral("false", XSD_BOOLEAN)
    ;

string:
      STRING_LITERAL1	-> unescapeString($1, 1)
    | STRING_LITERAL_LONG1	-> unescapeString($1, 3)
    | STRING_LITERAL2	-> unescapeString($1, 1)
    | STRING_LITERAL_LONG2	-> unescapeString($1, 3)
    ;

nodePredicate:
      nodeIri	
    | IT_a	-> "http://www.w3.org/1999/02/22-rdf-syntax-ns#type"
    ;

nodeIri:
      IRIREF	{
        const node = unescapeText($1.slice(1,-1), {});
        $$ = yy.dataMeta.base === null || absoluteIRI.test(node) ? node : yy.dataMeta._resolveIRI(node)
      }
    | PNAME_LN	-> parsePName($1, yy.dataMeta, yy)
    | APPINFO_COLON	-> parsePName($1, yy.dataMeta, yy)
    | PNAME_NS	-> yy.dataMeta.expandPrefix($1.substr(0, $1.length - 1), yy);
    ;

shapeIri:
      IRIREF	{
        const shape = unescapeText($1.slice(1,-1), {});
        $$ = yy.schemaMeta.base === null || absoluteIRI.test(shape) ? shape : yy.schemaMeta._resolveIRI(shape)
      }
    | PNAME_LN	-> parsePName($1, yy.schemaMeta, yy)
    | APPINFO_COLON	-> parsePName($1, yy.schemaMeta, yy)
    | PNAME_NS	-> yy.schemaMeta.expandPrefix($1.substr(0, $1.length - 1), yy);
    ;

