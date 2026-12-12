import { JtdType } from "@azerothian/jtd-types";
import {
  createArguments,
  createTypes,
  generateJDTFromSchema,
  generateJTDFromTypes,
  getImplementations,
  getRootMetadata,
} from "../src/index";
import customSchema from "./utils/custom-schema";
import demoSchema from "./utils/demo-schema";
import { buildSchema, GraphQLInterfaceType, GraphQLObjectType, GraphQLString } from "graphql";


test("jtd schema - root elements test", () => {
  const rootSchema = generateJDTFromSchema(demoSchema);
  expect(rootSchema.optionalProperties?.Query).not.toBeNull();
  expect(rootSchema.optionalProperties?.Mutation).not.toBeNull();
  expect(rootSchema.optionalProperties?.Query.metadata?.name).toEqual("Query")
  expect(rootSchema.optionalProperties?.Query.metadata?.rootElement).toEqual(true)
});

test("jtd schema - arguments test", () => {
  const rootSchema = generateJDTFromSchema(demoSchema);
  const queryTest1 = rootSchema.optionalProperties?.Query.properties?.queryTest1;
  expect(queryTest1?.arguments).not.toBeNull();
    // .definitions?.Person.arguments?.req?.type).toEqual(JtdType.STRING);
});


test("jtd schema - basic types - input and result", async() => {
  const rootSchema = generateJDTFromSchema(demoSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.definitions?.test1Result).toBeDefined();
  expect(rootSchema.definitions?.test1input1).toBeDefined();
});


test("jtd schema - basic types - boolean", async() => {
  const rootSchema = generateJDTFromSchema(demoSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.testBoolean?.type).toBe(JtdType.BOOLEAN);
});

test("jtd schema - custom types - no resolver", async() => {
  const rootSchema = generateJDTFromSchema(customSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.hello?.type).toBe(JtdType.STRING);
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.date?.type).toBe(JtdType.UNKNOWN);
});


test("jtd schema - custom types - with custom resolver", async() => {
  const rootSchema = generateJDTFromSchema(customSchema, {
    customScalarResolver: (name, type) => {
      if (type.toString() === "GQLTDate") {
        return JtdType.TIMESTAMP;
      }
      return undefined
    }
  });
  expect(rootSchema).toBeDefined();
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.hello?.type).toBe(JtdType.STRING);
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.date?.type).toBe(JtdType.TIMESTAMP);
});


test("jtd schema - id type", async() => {
  const rootSchema = generateJDTFromSchema(customSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.id?.type).toBe(JtdType.STRING);
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.id?.metadata?.id).toBe(true);
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.hello?.metadata).toBeUndefined();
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
    
    


  const rootSchema = generateJDTFromSchema(testSchema, {
    scalarPostProcessor: (typeDef, name, type, currentObject, isScalarType) => {
      if(name === "parentId" && typeDef.metadata) {
        typeDef.metadata = {...typeDef.metadata, name: "parent"};
      }
      return typeDef;
    }
  });
  expect(rootSchema).toBeDefined();
  expect(rootSchema?.definitions?.Child?.optionalProperties?.parentId?.metadata?.name).toEqual("parent");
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

  const rootSchema = generateJDTFromSchema(testSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema?.definitions?.ChildInput?.properties?.parentId?.nullable).toEqual(false);
});

const shapes = buildSchema(`
  interface Node { id: ID! }
  type User implements Node { id: ID! friends: [User!]! }
  type Post implements Node { id: ID! }
  union SearchResult = User | Post
  enum Level { LOW HIGH }
  scalar Date
  type Query {
    tags: [String]
    required: [String!]!
    matrix: [[Int!]]!
    levels: [Level!]
    dates: [[Date!]]
    node(id: ID!): Node
    search: [SearchResult!]!
  }
  type Subscription { postAdded: Post! }
`);

test("jtd schema - lists keep their item type at every level", () => {
  const query = generateJDTFromSchema(shapes).optionalProperties.Query;
  expect(query.optionalProperties?.tags).toEqual({ elements: { type: "string", nullable: true }, nullable: true });
  expect(query.properties?.required).toEqual({ elements: { type: "string", nullable: false }, nullable: false });
  expect(JSON.stringify(query.properties?.matrix)).toEqual(
    `{"elements":{"elements":{"type":"int32","nullable":false},"nullable":true},"nullable":false}`
  );
  expect(query.optionalProperties?.levels).toEqual({ elements: { ref: "Level", nullable: false }, nullable: true });
});

test("jtd schema - interfaces and unions are refs with definitions", () => {
  const root = generateJDTFromSchema(shapes);
  const query = root.optionalProperties.Query;
  expect(query.optionalProperties?.node?.ref).toEqual("Node");
  expect(query.properties?.search?.elements?.ref).toEqual("SearchResult");
  expect(JSON.stringify(root.definitions.Node)).toEqual(
    `{"metadata":{"name":"Node","interface":true,"implementations":["User","Post"]},"properties":{"id":{"type":"string","metadata":{"id":true},"nullable":false}},"optionalProperties":{}}`
  );
  expect(JSON.stringify(root.definitions.SearchResult)).toEqual(
    `{"metadata":{"name":"SearchResult","union":true},"discriminator":"__typename","mapping":{"User":{"ref":"User"},"Post":{"ref":"Post"}}}`
  );
});

test("jtd schema - custom scalar resolver gets the named type inside lists", () => {
  const seen: string[] = [];
  const root = generateJDTFromSchema(shapes, {
    customScalarResolver: (name, type) => {
      seen.push(type.toString());
      return JtdType.TIMESTAMP;
    },
  });
  expect(seen).toEqual(["Date"]);
  expect(root.optionalProperties.Query.optionalProperties?.dates?.elements?.elements?.type).toEqual(JtdType.TIMESTAMP);
});

test("jtd schema - root metadata names subscription", () => {
  const root = generateJDTFromSchema(shapes);
  expect(root.metadata).toEqual({ query: "Query", subscription: "Subscription" });
  expect(root.optionalProperties.Subscription).toBeDefined();
});

test("jtd schema - createTypes and generateJTDFromTypes match generateJDTFromSchema", () => {
  const schemaWithEmptyIface = buildSchema(`
    interface Node { id: ID! }
    interface Unimplemented { label: String }
    type User implements Node { id: ID! }
    type Post implements Node { id: ID! }
    input UserInput { name: String! }
    union Entity = User | Post
    enum Status { OPEN CLOSED }
    type Query { node: Node empty: Unimplemented entity: Entity status: Status }
    type Mutation { save(input: UserInput!): User }
  `);
  const direct = generateJDTFromSchema(schemaWithEmptyIface);
  const cfg = schemaWithEmptyIface.toConfig();
  const viaTypes = generateJTDFromTypes(createTypes(cfg), getRootMetadata(cfg));
  expect(JSON.stringify(viaTypes)).toEqual(JSON.stringify(direct));
  expect(direct.definitions.Unimplemented.metadata?.implementations).toEqual([]);
  const nodeIface = schemaWithEmptyIface.getType("Node") as GraphQLInterfaceType;
  expect(getImplementations(nodeIface, cfg)).toEqual(["User", "Post"]);
});

test("jtd schema - createArguments handles empty, undefined, and postProcessor", () => {
  const queryObj = demoSchema.getQueryType()!;
  const currentObject = { type: "GraphQLObjectType", data: queryObj.toConfig() };
  expect(createArguments(undefined, currentObject)).toBeUndefined();
  expect(createArguments({}, currentObject)).toBeUndefined();

  const argMap = { a: { type: GraphQLString } };
  expect(createArguments(argMap, currentObject)).toEqual({ a: { type: JtdType.STRING, nullable: true } });

  const processed = createArguments(argMap, currentObject, {
    scalarPostProcessor: (typeDef, name, _type, _curr, isScalar) => {
      if (isScalar && name === "a") {
        return { ...typeDef, metadata: { name: "arg" } };
      }
      return undefined;
    },
  });
  expect(processed?.a.metadata).toEqual({ name: "arg" });
});

test("jtd schema - currentObject.data is lazy and cached per object", () => {
  const schema = buildSchema(`
    input ItemInput { a: String! b: Int }
    type Item { a: String b: [String!]! c(x: Int): Int }
    type Query { item(input: ItemInput): Item }
  `);
  const itemType = schema.getType("Item") as GraphQLObjectType;
  const spy = jest.spyOn(itemType, "toConfig");

  // Without callbacks or when callbacks don't touch currentObject.data, toConfig is never called.
  generateJDTFromSchema(schema);
  generateJDTFromSchema(schema, {
    scalarPostProcessor: (typeDef) => typeDef,
  });
  expect(spy).not.toHaveBeenCalled();

  // When callbacks access currentObject.data across multiple fields, toConfig is called once and cached.
  const seenConfigs: unknown[] = [];
  generateJDTFromSchema(schema, {
    scalarPostProcessor: (typeDef, _name, _type, curr) => {
      if (curr.type === "GraphQLObjectType" && curr.data.name === "Item") {
        seenConfigs.push(curr.data);
      }
      return undefined;
    },
  });
  expect(spy).toHaveBeenCalledTimes(1);
  expect(seenConfigs.length).toBeGreaterThan(1);
  expect(seenConfigs.every((c) => c === seenConfigs[0])).toBe(true);

  // Setter overrides cached data cleanly.
  const replacement = { name: "Replaced", fields: {} } as any;
  let readAfterSet: unknown;
  generateJDTFromSchema(schema, {
    scalarPostProcessor: (typeDef, name, _type, curr) => {
      if (name === "a" && curr.type === "GraphQLObjectType") {
        curr.data = replacement;
        readAfterSet = curr.data;
      }
      return typeDef;
    },
  });
  expect(readAfterSet).toBe(replacement);
  spy.mockRestore();
});
