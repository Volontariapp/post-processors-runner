import {
  Module,
  Global,
  type DynamicModule,
  type OnApplicationShutdown,
  Inject,
} from '@nestjs/common';
import {
  PostgresBridgeModule,
  RedisBridgeModule,
  NestPostgresProvider,
  NestRedisProvider,
} from '@volontariapp/bridge-nest';
import { PostgresProvider, RedisProvider } from '@volontariapp/bridge';
import { CustomConfig } from '../config/custom-config.js';
import { Logger } from '@volontariapp/logger';

import { TypeOrmModule } from '@nestjs/typeorm';
import { EventQueueModel, JobsOutboxModel } from '@volontariapp/database';

@Global()
@Module({})
export class InfrastructureModule implements OnApplicationShutdown {
  constructor(
    @Inject(NestPostgresProvider) private readonly dbProvider: PostgresProvider,
    @Inject(NestRedisProvider) private readonly redisProvider: RedisProvider,
    @Inject(Logger) private readonly logger: Logger,
  ) {}

  static forRoot(config: CustomConfig): DynamicModule {
    return {
      module: InfrastructureModule,
      imports: [
        // the job outbox post-processors run on this DataSource, not on the Nest TypeORM one
        PostgresBridgeModule.register({
          host: config.db.host,
          port: config.db.port,
          username: config.db.username,
          password: config.db.password,
          database: config.db.database,
          ssl: config.db.ssl,
          entities: [EventQueueModel, JobsOutboxModel],
        }),
        RedisBridgeModule.register(config.redis),
        TypeOrmModule.forRoot({
          type: 'postgres',
          host: config.db.host,
          port: config.db.port,
          username: config.db.username,
          password: config.db.password,
          database: config.db.database,
          ssl: config.db.ssl ? { rejectUnauthorized: false } : false,
          autoLoadEntities: true,
          synchronize: false,
        }),
      ],
      exports: [PostgresBridgeModule, RedisBridgeModule, TypeOrmModule],
    };
  }

  async onApplicationShutdown(signal?: string) {
    this.logger.info(
      `Shutdown signal received: ${signal ?? 'none'}. Closing background connection pools...`,
    );
    await Promise.all([
      this.dbProvider.disconnect(),
      this.redisProvider.disconnect(),
    ]);
    this.logger.info(
      'Database and Redis connection pools closed successfully.',
    );
  }
}
