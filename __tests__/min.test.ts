import { generateJDTMinFromSchema, getRootMetadata } from "../src/index";
import { createArguments, createTypes, generateJTDMinFromTypes } from "../src/min";
import demoSchema from "./utils/demo-schema";
import customSchema from "./utils/custom-schema";
import { JtdMinType } from "@azerothian/jtd-types";
import { buildSchema, GraphQLString } from "graphql";

test("jtd schema - root elements test", () => {
  const rootSchema = generateJDTMinFromSchema(demoSchema);
  expect(rootSchema.p?.Query).not.toBeNull();
  expect(rootSchema.p?.Mutation).not.toBeNull();
  expect(rootSchema.p?.Query.md?.n).toEqual("Query")

});

test("jtd schema - arguments test", () => {
  const rootSchema = generateJDTMinFromSchema(demoSchema);
  const queryTest1 = rootSchema.p?.Query.p?.queryTest1;
  expect(queryTest1?.args).not.toBeNull();
    // .definitions?.Person.arguments?.req?.type).toEqual(JtdType.STRING);
});


test("jtd schema - basic types - input and result", async() => {
  const rootSchema = generateJDTMinFromSchema(demoSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.def?.test1Result).toBeDefined();
  expect(rootSchema.def?.test1input1).toBeDefined();
});




test("jtd schema - basic types - boolean", async() => {
  const rootSchema = generateJDTMinFromSchema(demoSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.p?.Query?.p?.testBoolean?.t).toBe(JtdMinType.BOOLEAN);
});

test("jtd schema - custom types - no resolver", async() => {
  const rootSchema = generateJDTMinFromSchema(customSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.p?.Query?.p?.hello?.t).toBe(JtdMinType.STRING);
  expect(rootSchema.p?.Query?.p?.date?.t).toBe(JtdMinType.UNKNOWN);
});


test("jtd schema - custom types - with custom resolver", async() => {
  const rootSchema = generateJDTMinFromSchema(customSchema, {
    customScalarResolver: (name, type) => {
      if (type.toString() === "GQLTDate") {
        return JtdMinType.TIMESTAMP;
      }
      return undefined
    }
  });
  expect(rootSchema).toBeDefined();
  expect(rootSchema.p?.Query?.p?.hello?.t).toBe(JtdMinType.STRING);
  expect(rootSchema.p?.Query?.p?.date?.t).toBe(JtdMinType.TIMESTAMP);
});

test("jtd schema - id type", async() => {
  const rootSchema = generateJDTMinFromSchema(customSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.p?.Query?.p?.id?.t).toBe(JtdMinType.STRING);
  expect(rootSchema.p?.Query?.p?.id?.md?.id).toBe(true);
  expect(rootSchema.p?.Query?.p?.hello?.md).toBeUndefined();
});



test("jtd schema - custom types - scalarPostProcessor", async() => {


  const testSchema = buildSchema(`
    type PageInfo {
      hasNextPage: Boolean
      hasPreviousPage: Boolean
      startCursor: String
      endCursor: String
    }
    
    
    type Parent {
      id: ID
      children: ChildEdge
    }
    
    type ChildEdge {
      edges: [ChildNode]
      pageInfo: PageInfo
    }
    type ChildNode {
      node: Child
    }
    type Child {
      id: ID
      parent: Parent
      parentId: ID
    }
    type Models {
      children: [ChildEdge]
    }
    type Query {
      models: Models
    }
    `, {
      
    });
    
    


  const rootSchema = generateJDTMinFromSchema(testSchema, {
    scalarPostProcessor: (typeDef, name, type, currentObject, isScalarType) => {
      if(name === "parentId" && typeDef.md) {
        typeDef.md = {...typeDef.md, n: "parent"};
      }
      return typeDef;
    }
  });
  expect(rootSchema).toBeDefined();
  expect(rootSchema?.def?.Child?.p?.parentId?.md?.n).toEqual("parent");
});


test("jtd schema - test required input", async() => {
  const testSchema = buildSchema(`
    input ChildInput {
      parentId: ID!
    }
    type Child {
      id: ID
      parentId: ID!
    }

    type Mutation {
      crateChild(input: ChildInput): Child
    }
    `, {
     
    });

  const rootSchema = generateJDTMinFromSchema(testSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema?.def?.ChildInput?.p?.parentId?.rq).toEqual(true);
});

const shapes = buildSchema(`
  interface Node { id: ID! }
  type User implements Node { id: ID! }
  union SearchResult = User
  enum Level { LOW HIGH }
  type Query {
    tags: [String]
    matrix: [[Int!]]!
    node: Node
    search: SearchResult
    level: Level
  }
  type Subscription { userAdded: User! }
`);

test("jtd min schema - lists keep their item type at every level", () => {
  const query = generateJDTMinFromSchema(shapes).p.Query;
  expect(JSON.stringify(query.p?.tags)).toEqual(`{"el":{"t":"st"}}`);
  expect(JSON.stringify(query.p?.matrix)).toEqual(`{"el":{"el":{"t":"i32","rq":true}},"rq":true}`);
});

test("jtd min schema - interfaces and unions are refs with definitions", () => {
  const root = generateJDTMinFromSchema(shapes);
  expect(root.p.Query.p?.node?.ref).toEqual("Node");
  expect(root.p.Query.p?.search?.ref).toEqual("SearchResult");
  expect(JSON.stringify(root.def.Node)).toEqual(
    `{"md":{"n":"Node","if":true,"im":["User"]},"p":{"id":{"t":"st","md":{"id":true},"rq":true}}}`
  );
  expect(JSON.stringify(root.def.SearchResult)).toEqual(
    `{"md":{"n":"SearchResult","un":true},"d":"__typename","mp":{"User":{"ref":"User"}}}`
  );
});

test("jtd min schema - enum values are written as em", () => {
  const root = generateJDTMinFromSchema(shapes);
  expect(JSON.stringify(root.def.Level)).toEqual(`{"md":{"n":"Level"},"em":["LOW","HIGH"]}`);
});

test("jtd min schema - root metadata names subscription", () => {
  expect(generateJDTMinFromSchema(shapes).md).toEqual({ query: "Query", subscription: "Subscription" });
});

test("jtd min schema - createTypes and generateJTDMinFromTypes match generateJDTMinFromSchema", () => {
  const schemaWithEmptyIface = buildSchema(`
    interface Node { id: ID! }
    interface Unimplemented { label: String }
    type User implements Node { id: ID! }
    input UserInput { name: String! }
    union Entity = User
    enum Status { OPEN CLOSED }
    type Query { node: Node empty: Unimplemented entity: Entity status: Status }
    type Mutation { save(input: UserInput!): User }
  `);
  const direct = generateJDTMinFromSchema(schemaWithEmptyIface);
  const cfg = schemaWithEmptyIface.toConfig();
  const viaTypes = generateJTDMinFromTypes(createTypes(cfg), getRootMetadata(cfg));
  expect(JSON.stringify(viaTypes)).toEqual(JSON.stringify(direct));
  expect(direct.def.Unimplemented.md?.im).toEqual([]);
});

test("jtd min schema - createArguments and scalarPostProcessor on inputs, lists, and args", () => {
  const queryObj = demoSchema.getQueryType()!;
  const currentObject = { type: "GraphQLObjectType", data: queryObj.toConfig() };
  expect(createArguments(undefined, currentObject)).toBeUndefined();
  expect(createArguments({}, currentObject)).toBeUndefined();
  expect(createArguments({ a: { type: GraphQLString } }, currentObject)).toEqual({ a: { t: JtdMinType.STRING } });

  const processed = createArguments({ a: { type: GraphQLString } }, currentObject, {
    scalarPostProcessor: (typeDef) => ({ ...typeDef, md: { n: "arg" } }),
  });
  expect(processed?.a.md).toEqual({ n: "arg" });

  const withPostProcessor = generateJDTMinFromSchema(demoSchema, {
    scalarPostProcessor: (typeDef, name, _type, _curr, isScalar) => {
      if (isScalar && name === "arg1") {
        return { ...typeDef, md: { n: "seen" } };
      }
      return undefined;
    },
  });
  expect(withPostProcessor.p.Query.p?.queryTest1?.args?.arg1?.md).toEqual({ n: "seen" });
});
