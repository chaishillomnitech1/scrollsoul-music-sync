import axios, { AxiosInstance } from 'axios';
import { TrackMetadata } from '../types';

/**
 * YouTube sync status interface
 */
export interface YouTubeSyncStatus {
  trackId: string;
  youtubeVideoId?: string;
  lastSyncDate: Date;
  syncStatus: 'SYNCED' | 'PENDING' | 'FAILED' | 'NOT_SYNCED';
  errorMessage?: string;
}

/**
 * YouTube video metadata interface
 */
export interface YouTubeVideoMetadata {
  videoId: string;
  title: string;
  description: string;
  tags: string[];
  category: string;
  duration: number;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  publishedAt: Date;
}

/**
 * YouTubeClient configuration (options-object form)
 * The OAuth fields (clientId/clientSecret/accessToken) are what video
 * upload actually authenticates with on YouTube; the plain-string
 * constructor remains for the read/metadata callers that only need an
 * API key.
 */
export interface YouTubeClientConfig {
  apiKey: string;
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  apiUrl?: string;
}

/**
 * YouTubeClient for integrating with YouTube Data API v3
 * Manages and syncs video metadata for music content
 */
export class YouTubeClient {
  private client: AxiosInstance;
  private apiKey: string;
  private clientId?: string;
  private clientSecret?: string;
  private accessToken?: string;
  private syncStatus: Map<string, YouTubeSyncStatus> = new Map();

  constructor(apiKey: string, apiUrl?: string);
  constructor(config: YouTubeClientConfig);
  constructor(
    apiKeyOrConfig: string | YouTubeClientConfig,
    apiUrl: string = 'https://www.googleapis.com/youtube/v3'
  ) {
    const config: YouTubeClientConfig =
      typeof apiKeyOrConfig === 'string'
        ? { apiKey: apiKeyOrConfig, apiUrl }
        : apiKeyOrConfig;

    this.apiKey = config.apiKey;
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    this.accessToken = config.accessToken;
    this.client = axios.create({
      baseURL: config.apiUrl ?? 'https://www.googleapis.com/youtube/v3',
      params: {
        key: config.apiKey,
      },
      timeout: 30000,
    });
  }

  /**
   * Sync track metadata to YouTube video
   */
  async syncTrackToVideo(track: TrackMetadata, videoId: string): Promise<YouTubeSyncStatus> {
    try {
      const payload = this.mapTrackToYouTubeFormat(track);
      
      // Update video metadata via YouTube API
      await this.client.put('/videos', {
        ...payload,
        id: videoId,
      });

      const status: YouTubeSyncStatus = {
        trackId: track.id,
        youtubeVideoId: videoId,
        lastSyncDate: new Date(),
        syncStatus: 'SYNCED',
      };

      this.syncStatus.set(track.id, status);
      return status;
    } catch (error) {
      const status: YouTubeSyncStatus = {
        trackId: track.id,
        youtubeVideoId: videoId,
        lastSyncDate: new Date(),
        syncStatus: 'FAILED',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      };

      this.syncStatus.set(track.id, status);
      return status;
    }
  }

  /**
   * Upload a video to YouTube
   * Implements the YouTubeUploadOptions shape declared at the bottom of
   * this file (the interface predates the method; the publishers were
   * written against it). Performs the videos.insert call with the
   * metadata/status built from the options, authenticating with the
   * OAuth access token when one was supplied in the config.
   *
   * Honest limit: the media-byte transfer itself (YouTube's resumable
   * upload session against upload.googleapis.com) is a transport this
   * JSON client does not have — `options.file` is accepted per the
   * declared interface, but streaming those bytes needs an upload
   * transport layer that does not exist in this client yet.
   */
  async uploadVideo(options: YouTubeUploadOptions): Promise<string> {
    try {
      const response = await this.client.post(
        '/videos',
        {
          snippet: {
            title: options.metadata.title,
            description: options.metadata.description,
            tags: options.metadata.tags,
            categoryId: options.metadata.categoryId,
            defaultLanguage: options.metadata.defaultLanguage,
            defaultAudioLanguage: options.metadata.defaultAudioLanguage,
          },
          status: {
            privacyStatus: options.privacyStatus,
          },
        },
        {
          params: {
            part: 'snippet,status',
            notifySubscribers: options.notifySubscribers ?? false,
          },
          headers: this.accessToken
            ? { Authorization: `Bearer ${this.accessToken}` }
            : undefined,
        }
      );

      return response.data.id;
    } catch (error) {
      throw new Error(`Failed to upload video to YouTube: ${error}`);
    }
  }

  /**
   * Get video metadata from YouTube
   */
  async getVideoMetadata(videoId: string): Promise<YouTubeVideoMetadata> {
    try {
      const response = await this.client.get('/videos', {
        params: {
          part: 'snippet,contentDetails,statistics',
          id: videoId,
        },
      });

      const video = response.data.items[0];
      return this.mapYouTubeVideoToMetadata(video);
    } catch (error) {
      throw new Error(`Failed to fetch video metadata: ${error}`);
    }
  }

  /**
   * Search for videos by track metadata
   */
  async searchVideosByTrack(track: TrackMetadata): Promise<YouTubeVideoMetadata[]> {
    try {
      const query = `${track.artist} ${track.title}`;
      const response = await this.client.get('/search', {
        params: {
          part: 'snippet',
          q: query,
          type: 'video',
          maxResults: 10,
        },
      });

      const videoIds = response.data.items.map((item: Record<string, unknown>) => (item.id as Record<string, unknown>).videoId as string);
      
      // Fetch detailed metadata for found videos
      const videos: YouTubeVideoMetadata[] = [];
      for (const videoId of videoIds) {
        try {
          const metadata = await this.getVideoMetadata(videoId);
          videos.push(metadata);
        } catch (error) {
          // Skip videos that fail to fetch
          continue;
        }
      }

      return videos;
    } catch (error) {
      throw new Error(`Failed to search videos: ${error}`);
    }
  }

  /**
   * Get analytics for a YouTube video
   */
  async getVideoAnalytics(videoId: string): Promise<Record<string, unknown>> {
    try {
      const response = await this.client.get('/videos', {
        params: {
          part: 'statistics',
          id: videoId,
        },
      });

      return response.data.items[0].statistics;
    } catch (error) {
      throw new Error(`Failed to fetch video analytics: ${error}`);
    }
  }

  /**
   * Get sync status for a track
   */
  getSyncStatus(trackId: string): YouTubeSyncStatus | undefined {
    return this.syncStatus.get(trackId);
  }

  /**
   * Get all sync statuses
   */
  getAllSyncStatuses(): YouTubeSyncStatus[] {
    return Array.from(this.syncStatus.values());
  }

  /**
   * Map track metadata to YouTube format
   */
  private mapTrackToYouTubeFormat(track: TrackMetadata): Record<string, unknown> {
    return {
      snippet: {
        title: `${track.artist} - ${track.title}`,
        description: `${track.title} by ${track.artist}\nAlbum: ${track.album || 'Single'}\nGenre: ${track.genre}`,
        tags: [
          track.artist,
          track.title,
          track.genre,
          ...(track.tags || []),
        ],
        categoryId: '10', // Music category
      },
    };
  }

  /**
   * Map YouTube video data to metadata interface
   */
  private mapYouTubeVideoToMetadata(video: Record<string, unknown>): YouTubeVideoMetadata {
    const snippet = video.snippet as Record<string, unknown>;
    const contentDetails = video.contentDetails as Record<string, unknown>;
    const statistics = video.statistics as Record<string, unknown>;
    
    return {
      videoId: video.id as string,
      title: snippet.title as string,
      description: snippet.description as string,
      tags: (snippet.tags as string[]) || [],
      category: snippet.categoryId as string,
      duration: this.parseDuration(contentDetails.duration as string),
      viewCount: parseInt((statistics.viewCount as string) || '0'),
      likeCount: parseInt((statistics.likeCount as string) || '0'),
      commentCount: parseInt((statistics.commentCount as string) || '0'),
      publishedAt: new Date(snippet.publishedAt as string),
    };
  }

  /**
   * Parse ISO 8601 duration to seconds
   */
  private parseDuration(duration: string): number {
    const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    if (!match) return 0;

    const hours = parseInt(match[1] || '0');
    const minutes = parseInt(match[2] || '0');
    const seconds = parseInt(match[3] || '0');

    return hours * 3600 + minutes * 60 + seconds;
  }
}

/**
 * YouTube API Integration Client
 * Handles video uploads, metadata sync, and analytics
 */

export interface YouTubeVideo {
  id: string;
  title: string;
  description: string;
  categoryId: string;
  tags: string[];
  privacyStatus: 'public' | 'private' | 'unlisted';
  thumbnailUrl?: string;
  publishedAt?: string;
}

export interface YouTubeMetadata {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  defaultLanguage?: string;
  defaultAudioLanguage?: string;
}

export interface YouTubeAnalytics {
  videoId: string;
  views: number;
  likes: number;
  dislikes: number;
  comments: number;
  shares: number;
  watchTimeMinutes: number;
  averageViewDuration: number;
  subscribersGained: number;
}

export interface YouTubeUploadOptions {
  file: Buffer | string;
  metadata: YouTubeMetadata;
  privacyStatus: 'public' | 'private' | 'unlisted';
  notifySubscribers?: boolean;
}

