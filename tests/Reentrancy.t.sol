// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {CampaignFactory} from "../contracts/CampaignFactory.sol";
import {ICampaign} from "../contracts/interfaces/ICampaign.sol";
import {ICampaignFactory} from "../contracts/interfaces/ICampaignFactory.sol";

contract ReentrantDonor {
    ICampaign public campaign;
    bool public attempted;
    bool public reentrySucceeded;

    function contribute(ICampaign campaign_, uint256 amount) external payable {
        campaign = campaign_;
        campaign.contribute{value: amount}();
    }

    function claim() external {
        campaign.claimRefund();
    }

    receive() external payable {
        if (!attempted) {
            attempted = true;
            (reentrySucceeded,) = address(campaign).call(
                abi.encodeCall(ICampaign.claimRefund, ())
            );
        }
    }
}

contract ReentrantCreator {
    ICampaign public campaign;
    bool public attempted;
    bool public reentrySucceeded;

    function create(
        ICampaignFactory factory,
        uint96 goal,
        uint64 deadline,
        uint96[] calldata amounts,
        uint32 challengeWindow
    ) external payable {
        campaign = ICampaign(
            factory.createCampaign{value: msg.value}(
                "Reentrancy campaign", "r2://uri", goal, deadline, amounts, challengeWindow
            )
        );
    }

    function deliver(uint8 milestoneId) external {
        campaign.deliver(milestoneId, keccak256(abi.encode("evidence", milestoneId)));
    }

    function withdraw() external {
        campaign.withdraw();
    }

    receive() external payable {
        if (!attempted) {
            attempted = true;
            (reentrySucceeded,) = address(campaign).call(
                abi.encodeCall(ICampaign.withdraw, ())
            );
        }
    }
}

contract ReentrancyTest is Test {
    uint96 internal constant DEPOSIT = 0.01 ether;
    uint96 internal constant GOAL = 10 ether;
    uint64 internal constant FUNDING_PERIOD = 7 days;
    uint32 internal constant WINDOW = 5 days;

    function _amounts() internal pure returns (uint96[] memory amounts) {
        amounts = new uint96[](3);
        amounts[0] = 4 ether;
        amounts[1] = 3 ether;
        amounts[2] = 3 ether;
    }

    function test_RefundReentrancyPaysOnce() public {
        vm.warp(1_800_000_000);
        CampaignFactory factory = new CampaignFactory(DEPOSIT);
        vm.deal(address(this), DEPOSIT);
        factory.createCampaign{value: DEPOSIT}(
            "Refund reentrancy",
            "r2://uri",
            GOAL,
            uint64(block.timestamp + FUNDING_PERIOD),
            _amounts(),
            WINDOW
        );
        ICampaign campaign = ICampaign(factory.campaignAt(0));
        ReentrantDonor donor = new ReentrantDonor();
        vm.deal(address(donor), 1 ether);
        donor.contribute(campaign, 1 ether);
        vm.warp(block.timestamp + FUNDING_PERIOD);
        campaign.finalizeOutcome();

        uint256 before = address(donor).balance;
        donor.claim();
        assertEq(address(donor).balance, before + 1 ether);
        assertTrue(donor.attempted());
        assertFalse(donor.reentrySucceeded());
        assertEq(campaign.contributionOf(address(donor)), 0);
    }

    function test_CreatorWithdrawalReentrancyPaysOnce() public {
        vm.warp(1_800_000_000);
        CampaignFactory factory = new CampaignFactory(DEPOSIT);
        ReentrantCreator creator = new ReentrantCreator();
        vm.deal(address(creator), DEPOSIT);
        creator.create{value: DEPOSIT}(
            ICampaignFactory(address(factory)),
            GOAL,
            uint64(block.timestamp + FUNDING_PERIOD),
            _amounts(),
            WINDOW
        );
        ICampaign campaign = creator.campaign();
        vm.deal(address(this), GOAL);
        campaign.contribute{value: GOAL}();
        vm.warp(block.timestamp + FUNDING_PERIOD);
        campaign.finalizeOutcome();
        for (uint8 milestoneId = 0; milestoneId < 3; ++milestoneId) {
            creator.deliver(milestoneId);
            vm.warp(block.timestamp + WINDOW + 1);
            campaign.release(milestoneId);
        }

        uint256 before = address(creator).balance;
        creator.withdraw();
        assertEq(address(creator).balance, before + GOAL + DEPOSIT);
        assertTrue(creator.attempted());
        assertFalse(creator.reentrySucceeded());
        assertEq(campaign.creatorWithdrawableAmount(), 0);
        assertEq(address(campaign).balance, 0);
    }
}
