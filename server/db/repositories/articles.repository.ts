// ==============================================================================
// SMART JOURNEY ARTICLES REPOSITORY
// Native MongoDB Atlas implementation for SEO Blog Articles
// ==============================================================================

import type { BlogPost, FAQItem, SEORequirements } from '../../../src/blogData';
import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';

export interface ArticleEntity extends BlogPost {
  status: 'published' | 'draft' | 'archived';
  createdAt: string;
  updatedAt: string;
}

function parseJson<T>(val: any, fallback: T): T {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val !== 'string') return val as T;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

function docToArticle(doc: any): ArticleEntity {
  const statusStr = String(doc.status || 'published').toLowerCase();
  const normalizedStatus =
    statusStr === 'published' || statusStr === 'draft' || statusStr === 'archived'
      ? (statusStr as 'published' | 'draft' | 'archived')
      : 'published';

  return {
    id: doc.id,
    title: doc.title,
    seoTitle: doc.seoTitle || doc.title,
    seoDescription: doc.seoDescription || doc.excerpt || '',
    slug: doc.slug,
    category: doc.category || 'Travel Guide',
    destination: doc.destination || 'Indonesia',
    excerpt: doc.excerpt || '',
    image: doc.image || '',
    readTime: doc.readTime || '5 Min Read',
    date: doc.date || '',
    author: doc.author || 'SmartJourney Editorial Team',
    keywords: parseJson<string[]>(doc.keywords, []),
    featured: Boolean(doc.featured),
    heroImagePrompt: doc.heroImagePrompt || '',
    featuredImageAltText: doc.featuredImageAltText || '',
    introduction: doc.introduction || '',
    history: doc.history || '',
    whyVisit: doc.whyVisit || '',
    bestTimeToVisit: doc.bestTimeToVisit || '',
    topAttractions: doc.topAttractions || '',
    bestActivities: doc.bestActivities || '',
    travelTips: doc.travelTips || '',
    weather: doc.weather || '',
    transportation: doc.transportation || '',
    nearbyAttractions: doc.nearbyAttractions || '',
    foodToTry: doc.foodToTry || '',
    localCulture: doc.localCulture || '',
    suggestedItinerary: doc.suggestedItinerary || '',
    faq: parseJson<FAQItem[]>(doc.faq, []),
    conclusion: doc.conclusion || '',
    callToAction: doc.callToAction || '',
    gallery: parseJson<string[]>(doc.gallery, []),
    seoRequirements: parseJson<SEORequirements>(doc.seoRequirements, {
      primaryKeyword: '',
      secondaryKeywords: [],
      metaDescription: '',
      seoTitle: '',
      slug: doc.slug,
      h1: '',
      h2: [],
      h3: [],
      imageAlt: '',
      internalLinkingSuggestions: [],
      externalLinkingSuggestions: [],
      schemaMarkupRecommendation: '',
      relatedKeywords: [],
    }),
    content: parseJson<{ sectionTitle: string; text: string }[]>(doc.content, []),
    status: normalizedStatus,
    createdAt: doc.createdAt || new Date().toISOString(),
    updatedAt: doc.updatedAt || new Date().toISOString(),
  };
}

export class ArticlesRepository {
  private async col() {
    return getCollection<ArticleEntity>(COLLECTIONS.ARTICLES);
  }

  async getAll(
    options: {
      publishedOnly?: boolean;
      status?: string;
      category?: string;
      destination?: string;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<ArticleEntity[]> {
    const col = await this.col();
    const filter: Record<string, any> = {};

    if (options.publishedOnly) {
      filter.status = 'published';
    } else if (options.status) {
      filter.status = assertSafeString(options.status, 'status');
    }
    if (options.category) {
      filter.category = assertSafeString(options.category, 'category');
    }
    if (options.destination) {
      filter.destination = assertSafeString(options.destination, 'destination');
    }

    let cursor = col.find(filter, { projection: { _id: 0 } }).sort({ createdAt: -1 });
    if (typeof options.offset === 'number' && Number.isFinite(options.offset) && options.offset >= 0) {
      cursor = cursor.skip(Math.max(0, Math.floor(options.offset)));
    }
    if (typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0) {
      cursor = cursor.limit(Math.max(1, Math.min(500, Math.floor(options.limit))));
    }

    const docs = await cursor.toArray();
    return docs.map(docToArticle);
  }

  async getBySlug(slug: string, options: { publishedOnly?: boolean } = {}): Promise<ArticleEntity | null> {
    const cleanSlug = assertSafeString(slug, 'slug');
    if (!cleanSlug) return null;
    const col = await this.col();
    const filter: Record<string, any> = { slug: cleanSlug };
    if (options.publishedOnly) filter.status = 'published';
    const doc = await col.findOne(filter, { projection: { _id: 0 } });
    return doc ? docToArticle(doc) : null;
  }

  async getById(id: string): Promise<ArticleEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return null;
    const col = await this.col();
    const doc = await col.findOne({ id: cleanId }, { projection: { _id: 0 } });
    return doc ? docToArticle(doc) : null;
  }

  async create(article: Partial<ArticleEntity> & { slug: string; title: string }): Promise<ArticleEntity> {
    const col = await this.col();
    const id =
      assertSafeString(article.id, 'id') ||
      `article-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const doc: ArticleEntity = {
      ...(article as ArticleEntity),
      id,
      slug: assertSafeString(article.slug, 'slug'),
      title: article.title,
      seoTitle: article.seoTitle || article.title,
      seoDescription: article.seoDescription || article.excerpt || '',
      category: article.category || 'Travel Guide',
      destination: article.destination || 'Indonesia',
      excerpt: article.excerpt || '',
      image: article.image || '',
      readTime: article.readTime || '5 Min Read',
      date: article.date || '',
      author: article.author || 'SmartJourney Editorial Team',
      keywords: parseJson<string[]>(article.keywords, []),
      featured: Boolean(article.featured),
      faq: parseJson<FAQItem[]>(article.faq, []),
      gallery: parseJson<string[]>(article.gallery, []),
      seoRequirements: parseJson<SEORequirements>(article.seoRequirements, {
        primaryKeyword: '',
        secondaryKeywords: [],
        metaDescription: '',
        seoTitle: '',
        slug: article.slug,
        h1: '',
        h2: [],
        h3: [],
        imageAlt: '',
        internalLinkingSuggestions: [],
        externalLinkingSuggestions: [],
        schemaMarkupRecommendation: '',
        relatedKeywords: [],
      }),
      content: parseJson<{ sectionTitle: string; text: string }[]>(article.content, []),
      status: article.status || 'published',
      createdAt: article.createdAt || now,
      updatedAt: article.updatedAt || now,
    };

    await col.insertOne(doc as any);
    const created = await this.getBySlug(doc.slug, { publishedOnly: false });
    if (!created) {
      throw new Error(`Failed to retrieve newly created article with slug ${doc.slug}`);
    }
    return created;
  }

  async update(slug: string, updates: Partial<ArticleEntity>): Promise<ArticleEntity | null> {
    const cleanSlug = assertSafeString(slug, 'slug');
    const existing = await this.getBySlug(cleanSlug, { publishedOnly: false });
    if (!existing) return null;

    const setDoc: Record<string, any> = { updatedAt: new Date().toISOString() };
    const allowedFields = [
      'title',
      'seoTitle',
      'seoDescription',
      'category',
      'destination',
      'excerpt',
      'image',
      'readTime',
      'date',
      'author',
      'heroImagePrompt',
      'featuredImageAltText',
      'introduction',
      'history',
      'whyVisit',
      'bestTimeToVisit',
      'topAttractions',
      'bestActivities',
      'travelTips',
      'weather',
      'transportation',
      'nearbyAttractions',
      'foodToTry',
      'localCulture',
      'suggestedItinerary',
      'conclusion',
      'callToAction',
      'status',
      'keywords',
      'faq',
      'gallery',
      'seoRequirements',
      'content',
      'slug',
    ];

    for (const key of allowedFields) {
      if ((updates as any)[key] !== undefined) {
        setDoc[key] = (updates as any)[key];
      }
    }
    if (updates.featured !== undefined) setDoc.featured = Boolean(updates.featured);

    const col = await this.col();
    await col.updateOne({ slug: cleanSlug }, { $set: setDoc });
    return this.getBySlug(updates.slug || cleanSlug, { publishedOnly: false });
  }

  async delete(slug: string): Promise<boolean> {
    const cleanSlug = assertSafeString(slug, 'slug');
    if (!cleanSlug) return false;
    const col = await this.col();
    const result = await col.deleteOne({ slug: cleanSlug });
    return result.deletedCount > 0;
  }

  async count(options: { publishedOnly?: boolean; status?: string } = {}): Promise<number> {
    const col = await this.col();
    const filter: Record<string, any> = {};
    if (options.publishedOnly) {
      filter.status = 'published';
    } else if (options.status) {
      filter.status = assertSafeString(options.status, 'status');
    }
    return col.countDocuments(filter);
  }

  async seedInitialArticles(
    posts: BlogPost[]
  ): Promise<{ seeded: number; skipped: number; total: number }> {
    let seeded = 0;
    let skipped = 0;

    for (const post of posts) {
      if (!post.slug) continue;
      const existing = await this.getBySlug(post.slug, { publishedOnly: false });
      if (existing) {
        skipped++;
        continue;
      }
      const existingById = await this.getById(post.id);
      if (existingById) {
        skipped++;
        continue;
      }

      let parsedDateIso: string;
      try {
        parsedDateIso = post.date ? new Date(post.date).toISOString() : new Date().toISOString();
        if (Number.isNaN(new Date(parsedDateIso).getTime())) {
          parsedDateIso = new Date().toISOString();
        }
      } catch {
        parsedDateIso = new Date().toISOString();
      }

      await this.create({
        ...post,
        status: 'published',
        createdAt: parsedDateIso,
        updatedAt: new Date().toISOString(),
      });
      seeded++;
    }

    return { seeded, skipped, total: posts.length };
  }
}

export const articlesRepo = new ArticlesRepository();
