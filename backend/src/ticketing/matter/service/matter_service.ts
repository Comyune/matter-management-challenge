import { MatterRepo } from '../repo/matter_repo.js';
import { Matter, MatterListParams, MatterListResponse, StatusValue, CurrencyValue, UserValue } from '../../types.js';

export class MatterService {
  private matterRepo: MatterRepo;

  constructor() {
    this.matterRepo = new MatterRepo();
  }

  async getMatters(params: MatterListParams): Promise<MatterListResponse> {
    const { page = 1, limit = 25 } = params;
    const { matters, total } = await this.matterRepo.getMatters(params);
    const totalPages = Math.ceil(total / limit);

    return {
      data: matters,
      total,
      page,
      limit,
      totalPages,
    };
  }

  async getMatterById(matterId: string): Promise<Matter | null> {
    const matter = await this.matterRepo.getMatterById(matterId);
    
    if (!matter) {
      return null;
    }

    return matter;
  }

  async updateMatter(
    matterId: string,
    fieldId: string,
    fieldType: string,
    value: string | number | boolean | Date | CurrencyValue | UserValue | StatusValue | null,
    userId: number,
  ): Promise<void> {
    await this.matterRepo.updateMatterField(matterId, fieldId, fieldType, value, userId);
  }
}

export default MatterService;

